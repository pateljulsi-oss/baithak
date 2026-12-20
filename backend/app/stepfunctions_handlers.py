import uuid
from datetime import datetime, timezone
from typing import Any

from app.domain.enums import SolverMode, SolverStatus
from app.repositories.base import EventRepository
from app.repositories.factory import get_repository
from app.solver.engine import solve_seating_plan
from app.solver.validator import validate_plan

# Deterministic prime offsets applied to base_seed for parallel multi-seed exploration.
PARALLEL_SEED_OFFSETS: tuple[int, ...] = (0, 101, 211, 307)
_MAX_SEED = 2_147_483_647


def compute_deterministic_seeds(base_seed: int) -> list[int]:
    """Derive distinct deterministic candidate seeds from base_seed."""
    clamped = max(0, min(_MAX_SEED, int(base_seed)))
    seeds: list[int] = []
    seen: set[int] = set()
    for offset in PARALLEL_SEED_OFFSETS:
        candidate = (clamped + offset) % _MAX_SEED
        while candidate in seen:
            candidate = (candidate + 1) % _MAX_SEED
        seen.add(candidate)
        seeds.append(candidate)
    return seeds


def prepare_seed_candidates(
    payload: dict[str, Any], repo: EventRepository | None = None
) -> dict[str, Any]:
    """
    Step Functions Stage 1:
    Mark SolveJob RUNNING, verify event exists, and emit deterministic seed branch payloads.
    """
    repository = repo or get_repository()
    job_id = str(payload["job_id"])
    event_id = str(payload["event_id"])
    mode = SolverMode(payload.get("mode", SolverMode.RESPECT_LOCKS.value))
    base_seed = int(payload.get("base_seed", 42))
    time_budget_ms = int(payload.get("time_budget_ms", 5000))
    label = str(payload.get("label", ""))

    # Verify event is readable before fanning out worker tasks.
    repository.get_event(event_id)

    job = repository.get_job(job_id)
    job.status = "RUNNING"
    repository.save_job(job)

    seeds = compute_deterministic_seeds(base_seed)
    candidates = [
        {
            "job_id": job_id,
            "event_id": event_id,
            "mode": mode.value,
            "seed": seed,
            "candidate_index": idx,
            "time_budget_ms": time_budget_ms,
            "label": label,
        }
        for idx, seed in enumerate(seeds)
    ]
    return {
        "job_id": job_id,
        "event_id": event_id,
        "mode": mode.value,
        "base_seed": base_seed,
        "time_budget_ms": time_budget_ms,
        "label": label,
        "candidates": candidates,
    }


def run_seed_worker(
    payload: dict[str, Any], repo: EventRepository | None = None
) -> dict[str, Any]:
    """
    Step Functions Stage 2 (Map Branch):
    Execute deterministic solver for one seed, persist candidate plan transiently,
    and return compact metadata (< 2 KB) so Step Functions state stays well under 256 KB.
    """
    repository = repo or get_repository()
    job_id = str(payload["job_id"])
    event_id = str(payload["event_id"])
    mode = SolverMode(payload.get("mode", SolverMode.RESPECT_LOCKS.value))
    seed = int(payload["seed"])
    time_budget_ms = int(payload.get("time_budget_ms", 5000))
    label = str(payload.get("label", ""))

    event = repository.get_event(event_id)
    next_version = event.latest_plan_version + 1
    plan = solve_seating_plan(
        event=event,
        mode=mode,
        seed=seed,
        time_budget_ms=time_budget_ms,
        version=next_version,
        label=label or f"Parallel Solver Plan v{next_version} (seed {seed})",
        source="solver",
    )

    if plan.status == SolverStatus.VALID and plan.validation_report.is_valid:
        repository.save_candidate_plan(job_id=job_id, seed=seed, plan=plan)

    return {
        "seed": seed,
        "solver_status": plan.status.value,
        "is_valid": plan.validation_report.is_valid,
        "hard_violations": len(plan.validation_report.hard_violations),
        "soft_score": plan.soft_score.total_score,
        "runtime_ms": plan.runtime_ms,
        "diagnostics": plan.diagnostics[:5],
    }


def finalize_best_plan(
    payload: dict[str, Any], repo: EventRepository | None = None
) -> dict[str, Any]:
    """
    Step Functions Stage 3:
    Collect all candidate results, rank VALID candidates by highest soft_score,
    independently re-validate hard constraints before accepting, persist one immutable
    final plan version, update SolveJob, and clean up temporary candidate records.
    """
    repository = repo or get_repository()
    job_id = str(payload["job_id"])
    event_id = str(payload["event_id"])
    mode = SolverMode(payload.get("mode", SolverMode.RESPECT_LOCKS.value))
    label = str(payload.get("label", ""))
    candidate_results: list[dict[str, Any]] = list(payload.get("candidate_results", []))

    job = repository.get_job(job_id)
    event = repository.get_event(event_id)

    valid_candidates = [
        c
        for c in candidate_results
        if c.get("solver_status") == SolverStatus.VALID.value
        and c.get("is_valid") is True
        and int(c.get("hard_violations", 1)) == 0
    ]
    valid_candidates.sort(
        key=lambda c: (
            -float(c.get("soft_score", float("-inf"))),
            float(c.get("runtime_ms", float("inf"))),
            int(c.get("seed", 0)),
        )
    )

    winning_plan = None
    validation_rejections: list[str] = []

    try:
        for cand_meta in valid_candidates:
            cand_seed = int(cand_meta["seed"])
            cand_plan = repository.get_candidate_plan(event_id, job_id, cand_seed)

            # Independent hard-constraint verification before accepting any branch output.
            report = validate_plan(
                event=event,
                household_assignments=cand_plan.household_assignments,
                guest_assignments=cand_plan.guest_assignments,
                mode=mode,
            )
            if not report.is_valid:
                validation_rejections.append(
                    f"Seed {cand_seed} rejected by final validator: {report.summary}"
                )
                continue

            next_version = event.latest_plan_version + 1
            winning_plan = cand_plan.model_copy(
                update={
                    "plan_id": f"plan-{uuid.uuid4().hex[:10]}",
                    "version": next_version,
                    "created_at": datetime.now(timezone.utc),
                    "validation_report": report,
                    "label": label or f"Parallel Solver Plan v{next_version} (seed {cand_seed})",
                    "source": "solver",
                }
            )
            break

        job.completed_at = datetime.now(timezone.utc)

        if winning_plan is not None:
            saved = repository.save_plan(event_id, winning_plan)
            job.status = "COMPLETED"
            job.solver_status = SolverStatus.VALID
            job.plan_id = saved.plan_id
            job.plan_version = saved.version
            job.error = None
            repository.save_job(job)
            return {
                "job_id": job_id,
                "status": job.status,
                "solver_status": SolverStatus.VALID.value,
                "plan_id": saved.plan_id,
                "plan_version": saved.version,
                "winning_seed": saved.seed,
                "soft_score": saved.soft_score.total_score,
                "candidates_evaluated": len(candidate_results),
            }

        # No valid candidate succeeded: distinguish INVALID_INPUT, TIMEOUT, INFEASIBLE, or FAILED.
        statuses = {str(c.get("solver_status", "")) for c in candidate_results}
        diagnostics: list[str] = list(validation_rejections)
        for c in candidate_results:
            for d in c.get("diagnostics", []) or []:
                if d not in diagnostics:
                    diagnostics.append(str(d))
            if c.get("error"):
                diagnostics.append(str(c["error"]))

        if SolverStatus.INVALID_INPUT.value in statuses:
            job.status = "COMPLETED"
            job.solver_status = SolverStatus.INVALID_INPUT
            job.error = "; ".join(diagnostics) or "Event input failed preflight validation."
        elif SolverStatus.TIMEOUT.value in statuses:
            job.status = "COMPLETED"
            job.solver_status = SolverStatus.TIMEOUT
            job.error = "; ".join(diagnostics) or "Parallel solver branches exceeded time budget."
        elif SolverStatus.INFEASIBLE.value in statuses or validation_rejections:
            job.status = "COMPLETED"
            job.solver_status = SolverStatus.INFEASIBLE
            job.error = "; ".join(diagnostics) or "No feasible table assignment satisfies all hard constraints."
        else:
            job.status = "FAILED"
            job.solver_status = None
            job.error = "; ".join(diagnostics) or "All parallel solver workers failed."

        repository.save_job(job)
        return {
            "job_id": job_id,
            "status": job.status,
            "solver_status": job.solver_status.value if job.solver_status else None,
            "plan_id": None,
            "error": job.error,
            "candidates_evaluated": len(candidate_results),
        }
    finally:
        repository.delete_candidate_plans(event_id, job_id)


def mark_job_failed(
    payload: dict[str, Any], repo: EventRepository | None = None
) -> dict[str, Any]:
    """Step Functions top-level failure handler."""
    repository = repo or get_repository()
    job_id = str(payload.get("job_id", ""))
    event_id = str(payload.get("event_id", ""))
    err_info = payload.get("error_info") or {}
    if isinstance(err_info, dict):
        cause = str(err_info.get("Cause") or err_info.get("Error") or "Step Functions workflow failed.")
    else:
        cause = str(err_info)

    if job_id:
        job = repository.get_job(job_id)
        job.status = "FAILED"
        job.completed_at = datetime.now(timezone.utc)
        job.error = cause[:500]
        repository.save_job(job)
    if event_id and job_id:
        repository.delete_candidate_plans(event_id, job_id)
    return {"job_id": job_id, "status": "FAILED", "error": cause[:500]}


def prepare_seeds_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    return prepare_seed_candidates(event)


def seed_worker_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    return run_seed_worker(event)


def finalize_plan_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    return finalize_best_plan(event)


def fail_job_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    return mark_job_failed(event)