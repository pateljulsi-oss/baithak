import time
import uuid

from app.domain.enums import SolverMode, SolverStatus
from app.domain.event import Event
from app.domain.plan import MovedHouseholdRecord, RepairProposal, SeatingPlan
from app.solver.constraints import ProblemContext
from app.solver.engine import solve_seating_plan
from app.solver.validator import validate_plan


def repair_seating_plan(
    updated_event: Event,
    previous_plan: SeatingPlan,
    mode: SolverMode = SolverMode.RESPECT_LOCKS,
    seed: int = 42,
    time_budget_ms: int = 5000,
) -> tuple[RepairProposal, SeatingPlan | None]:
    """
    Deterministic minimal-disruption repair for late RSVP / guest / constraint updates.

    Priority order:
    1. Zero hard-constraint violations
    2. Minimize number of existing households moved
    3. Minimize importance-weighted disruption
    4. Improve soft preference quality

    If repair is INFEASIBLE or TIMEOUT, returns (proposal, None) without modifying previous_plan.
    """
    t_start = time.perf_counter()
    repair_id = f"rep-{uuid.uuid4().hex[:10]}"

    ctx = ProblemContext.build(updated_event, mode=mode)
    old_hh_map = previous_plan.household_assignments
    new_hh_ids = set(ctx.household_specs.keys())
    old_hh_ids = set(old_hh_map.keys())

    added_households = sorted(new_hh_ids - old_hh_ids)
    removed_households = sorted(old_hh_ids - new_hh_ids)
    surviving_households = sorted(new_hh_ids & old_hh_ids)

    prev_validation = validate_plan(
        updated_event,
        previous_plan.household_assignments,
        previous_plan.guest_assignments,
        mode=mode,
    )
    hard_before = len(prev_validation.hard_violations)
    soft_before = previous_plan.soft_score.total_score

    def _build_failed_proposal(
        status: SolverStatus, note: str
    ) -> tuple[RepairProposal, None]:
        proposal = RepairProposal(
            repair_id=repair_id,
            event_id=updated_event.id,
            previous_plan_id=previous_plan.plan_id,
            previous_version=previous_plan.version,
            new_plan_id=None,
            new_version=None,
            status=status,
            added_households=added_households,
            removed_households=removed_households,
            unchanged_households=surviving_households,
            hard_violations_before=hard_before,
            hard_violations_after=hard_before,
            soft_score_before=soft_before,
            soft_score_after=soft_before,
            disruption_score=0.0,
            runtime_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
            applied=False,
            notes=note,
        )
        return proposal, None

    # Identify surviving households whose old table is still statically compatible
    compatible_locks: dict[str, str] = {}
    for hid in surviving_households:
        old_tid = old_hh_map.get(hid)
        if old_tid is None:
            continue
        compat_ids = {t.id for t in ctx.compatible_tables_for_household(hid)}
        if old_tid in compat_ids:
            compatible_locks[hid] = old_tid

    # Remove lock from any household in a keep-apart conflict on the same old table
    # (keep the higher-importance household locked, breaking ties deterministically by ID)
    by_old_table: dict[str, list[str]] = {}
    for hid in sorted(compatible_locks.keys()):
        tid = compatible_locks[hid]
        by_old_table.setdefault(tid, []).append(hid)

    for tid in sorted(by_old_table.keys()):
        hids = by_old_table[tid]
        hids_sorted = sorted(
            hids,
            key=lambda h: (-ctx.household_specs[h].household.importance_weight, h),
        )
        kept: list[str] = []
        for hid in hids_sorted:
            spec = ctx.household_specs[hid]
            conflicts_kept = any(
                ctx.are_guests_separated(g1.id, g2.id)
                for g1 in spec.attending_guests
                for kh in kept
                for g2 in ctx.household_specs[kh].attending_guests
            )
            if conflicts_kept:
                compatible_locks.pop(hid, None)
            else:
                kept.append(hid)

    next_version = max(previous_plan.version, updated_event.latest_plan_version) + 1
    candidate_plan: SeatingPlan | None = None

    if mode == SolverMode.RESPECT_LOCKS:
        # Attempt 1: Lock ALL compatible surviving households (zero-disruption repair)
        if compatible_locks:
            plan_locked = solve_seating_plan(
                event=updated_event,
                mode=mode,
                seed=seed,
                time_budget_ms=max(200, int(time_budget_ms * 0.35)),
                version=next_version,
                parent_plan_id=previous_plan.plan_id,
                parent_version=previous_plan.version,
                locked_household_assignments=compatible_locks,
                reference_household_assignments=old_hh_map,
                label=f"Repaired Plan v{next_version}",
                source="repair",
            )
            if plan_locked.status == SolverStatus.VALID:
                candidate_plan = plan_locked

        # Attempt 2: Unlock lowest-importance non-pinned households deterministically
        if candidate_plan is None and compatible_locks:
            unlock_order = sorted(
                [
                    hid
                    for hid in compatible_locks
                    if ctx.household_specs[hid].pinned_table_id is None
                ],
                key=lambda h: (ctx.household_specs[h].household.importance_weight, h),
            )
            partial_locks = dict(compatible_locks)
            for hid_to_unlock in unlock_order:
                elapsed = (time.perf_counter() - t_start) * 1000.0
                if elapsed >= time_budget_ms * 0.85:
                    break
                partial_locks.pop(hid_to_unlock, None)
                attempt = solve_seating_plan(
                    event=updated_event,
                    mode=mode,
                    seed=seed,
                    time_budget_ms=max(250, int(time_budget_ms * 0.25)),
                    version=next_version,
                    parent_plan_id=previous_plan.plan_id,
                    parent_version=previous_plan.version,
                    locked_household_assignments=partial_locks,
                    reference_household_assignments=old_hh_map,
                    label=f"Repaired Plan v{next_version}",
                    source="repair",
                )
                if attempt.status == SolverStatus.VALID:
                    candidate_plan = attempt
                    break

    # Attempt 3: Full flexibility with disruption penalty guiding Simulated Annealing
    if candidate_plan is None:
        elapsed = (time.perf_counter() - t_start) * 1000.0
        rem_budget = max(250, int(max(time_budget_ms * 0.4, time_budget_ms - elapsed)))
        candidate_plan = solve_seating_plan(
            event=updated_event,
            mode=mode,
            seed=seed,
            time_budget_ms=rem_budget,
            version=next_version,
            parent_plan_id=previous_plan.plan_id,
            parent_version=previous_plan.version,
            locked_household_assignments=None,
            reference_household_assignments=old_hh_map,
            label=f"Repaired Plan v{next_version}",
            source="repair",
        )

    if candidate_plan.status != SolverStatus.VALID:
        return _build_failed_proposal(
            candidate_plan.status,
            f"Repair failed ({candidate_plan.status}): {'; '.join(candidate_plan.diagnostics)}. Previous plan v{previous_plan.version} preserved.",
        )

    moved_households: list[MovedHouseholdRecord] = []
    unchanged_households: list[str] = []
    disruption_score = 0.0

    for hid in surviving_households:
        old_tid = old_hh_map.get(hid)
        new_tid = candidate_plan.household_assignments.get(hid)
        spec = ctx.household_specs[hid]

        if old_tid == new_tid:
            unchanged_households.append(hid)
        else:
            old_name = ctx.tables_by_id[old_tid].name if old_tid in ctx.tables_by_id else old_tid
            new_name = ctx.tables_by_id[new_tid].name if new_tid in ctx.tables_by_id else new_tid
            reason = _explain_move(ctx, hid, old_tid, new_tid)
            disruption_score += 1.0 + spec.household.importance_weight
            moved_households.append(
                MovedHouseholdRecord(
                    household_id=hid,
                    household_name=spec.household.name,
                    old_table_id=old_tid,
                    old_table_name=old_name,
                    new_table_id=new_tid,
                    new_table_name=new_name,
                    reason=reason,
                    importance_weight=spec.household.importance_weight,
                )
            )

    proposal = RepairProposal(
        repair_id=repair_id,
        event_id=updated_event.id,
        previous_plan_id=previous_plan.plan_id,
        previous_version=previous_plan.version,
        new_plan_id=candidate_plan.plan_id,
        new_version=candidate_plan.version,
        status=SolverStatus.VALID,
        moved_households=moved_households,
        added_households=added_households,
        removed_households=removed_households,
        unchanged_households=unchanged_households,
        hard_violations_before=hard_before,
        hard_violations_after=len(candidate_plan.validation_report.hard_violations),
        soft_score_before=soft_before,
        soft_score_after=candidate_plan.soft_score.total_score,
        disruption_score=round(disruption_score, 3),
        runtime_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
        applied=True,
        notes=(
            f"Repaired cleanly: {len(moved_households)} household(s) moved, "
            f"{len(added_households)} added, {len(removed_households)} removed, "
            f"{len(unchanged_households)} unchanged."
        ),
    )
    return proposal, candidate_plan


def _explain_move(
    ctx: ProblemContext, hid: str, old_tid: str | None, new_tid: str | None
) -> str:
    spec = ctx.household_specs[hid]
    if old_tid is None:
        return "Previously unassigned; seated during repair."
    if old_tid not in ctx.tables_by_id:
        return "Previous table was removed from venue."
    old_table = ctx.tables_by_id[old_tid]
    if spec.has_cold_sensitive and old_table.thermal_zone == "draughty":
        return "Moved out of draughty zone due to cold-sensitive requirement."
    if spec.requires_step_free and not old_table.step_free:
        return "Moved to a step-free table for accessibility."
    return "Relocated to resolve capacity or constraint changes with minimal overall disruption."