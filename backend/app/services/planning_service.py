import json
import uuid
from datetime import datetime, timezone

import boto3

from app.config import get_settings
from app.core.auth import AuthenticatedOrganiser, authorize_event_access
from app.domain.enums import SolverMode, SolverStatus, ViolationSeverity, ViolationType
from app.domain.event import SolveJob
from app.domain.plan import HardViolation, MovedHouseholdRecord, SeatingPlan
from app.repositories.base import EventRepository, NotFoundError, RevisionConflictError
from app.schemas.planning import (
    JobStatusResponse,
    PlanDiffResponse,
    PlanListResponse,
    RepairRequest,
    RepairResponse,
    SolveJobAcceptedResponse,
    SolveRequest,
    ValidatePlacementRequest,
    ValidatePlacementResponse,
)
from app.solver.constraints import ProblemContext
from app.solver.engine import solve_seating_plan
from app.solver.repair import repair_seating_plan
from app.solver.validator import validate_plan


class PlanningService:
    """Coordinates authorized solve jobs, Step Functions dispatch, repairs, plans, and diffs."""

    def __init__(self, repository: EventRepository) -> None:
        self._repo = repository

    def enqueue_solve_job(
        self,
        event_id: str,
        req: SolveRequest,
        organiser: AuthenticatedOrganiser,
        api_prefix: str = "/api/v1",
    ) -> SolveJobAcceptedResponse:
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)

        if req.expected_revision is not None and event.revision != req.expected_revision:
            raise RevisionConflictError(
                f"Stale solve request for event '{event_id}': expected revision "
                f"{req.expected_revision}, current revision is {event.revision}."
            )

        job = SolveJob(
            job_id=f"job-{uuid.uuid4().hex[:10]}",
            event_id=event_id,
            status="PENDING",
            mode=req.mode,
            seed=req.seed,
        )
        self._repo.save_job(job)
        return SolveJobAcceptedResponse(
            job_id=job.job_id,
            event_id=event_id,
            status=job.status,
            poll_url=f"{api_prefix}/jobs/{job.job_id}",
        )

    def start_step_functions_solve(
        self,
        job_id: str,
        event_id: str,
        req: SolveRequest,
        state_machine_arn: str,
    ) -> str:
        """Start the AWS Step Functions multi-seed parallel solver state machine."""
        settings = get_settings()
        client = boto3.client("stepfunctions", region_name=settings.aws_region)
        execution_input = {
            "job_id": job_id,
            "event_id": event_id,
            "mode": req.mode.value,
            "base_seed": req.seed,
            "time_budget_ms": req.time_budget_ms,
            "label": req.label,
        }
        resp = client.start_execution(
            stateMachineArn=state_machine_arn,
            name=f"{job_id}-{uuid.uuid4().hex[:6]}",
            input=json.dumps(execution_input),
        )
        return str(resp.get("executionArn", ""))

    def fail_solve_job(self, job_id: str, error_message: str) -> None:
        job = self._repo.get_job(job_id)
        job.status = "FAILED"
        job.completed_at = datetime.now(timezone.utc)
        job.error = error_message
        self._repo.save_job(job)

    def execute_solve_job(self, job_id: str, req: SolveRequest) -> None:
        job = self._repo.get_job(job_id)
        job.status = "RUNNING"
        self._repo.save_job(job)

        try:
            event = self._repo.get_event(job.event_id)
            next_version = event.latest_plan_version + 1
            plan = solve_seating_plan(
                event=event,
                mode=req.mode,
                seed=req.seed,
                time_budget_ms=req.time_budget_ms,
                version=next_version,
                label=req.label or f"Solver Plan v{next_version}",
                source="solver",
            )

            job.solver_status = plan.status
            job.completed_at = datetime.now(timezone.utc)

            if plan.status == SolverStatus.VALID:
                saved = self._repo.save_plan(event.id, plan)
                job.plan_id = saved.plan_id
                job.plan_version = saved.version
                job.status = "COMPLETED"
            else:
                job.status = "COMPLETED"
                job.error = (
                    "; ".join(plan.diagnostics)
                    or f"Solver finished with status {plan.status}."
                )

            self._repo.save_job(job)
        except Exception as exc:
            job.status = "FAILED"
            job.completed_at = datetime.now(timezone.utc)
            job.error = str(exc)
            self._repo.save_job(job)

    def get_job_status(
        self, job_id: str, organiser: AuthenticatedOrganiser
    ) -> JobStatusResponse:
        job = self._repo.get_job(job_id)
        event = self._repo.get_event(job.event_id)
        authorize_event_access(event.owner_sub, organiser)

        plan: SeatingPlan | None = None
        if job.plan_id:
            try:
                plan = self._repo.get_plan(job.plan_id)
            except NotFoundError:
                plan = None

        return JobStatusResponse(
            job_id=job.job_id,
            event_id=job.event_id,
            status=job.status,
            mode=job.mode,
            seed=job.seed,
            created_at=job.created_at,
            completed_at=job.completed_at,
            solver_status=job.solver_status,
            plan_id=job.plan_id,
            plan_version=job.plan_version,
            error=job.error,
            plan=plan,
        )

    def validate_manual_placement(
        self,
        event_id: str,
        req: ValidatePlacementRequest,
        organiser: AuthenticatedOrganiser,
    ) -> ValidatePlacementResponse:
        """Authoritatively validate a manual guest placement or swap against all hard constraints."""
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)

        if event.venue is None:
            v = HardViolation(
                id="no-venue",
                severity=ViolationSeverity.HIGH,
                type=ViolationType.ACCESSIBILITY_MISMATCH,
                title="Venue not configured",
                detail="Configure a venue and tables before seating guests.",
            )
            return ValidatePlacementResponse(is_valid=False, reason=v.detail, violations=[v])

        guest = event.get_guest(req.guest_id)
        if guest is None:
            raise NotFoundError(f"Guest '{req.guest_id}' not found in event '{event_id}'.")

        swap_guest = (
            event.get_guest(req.swap_with_guest_id)
            if req.swap_with_guest_id
            else None
        )
        if req.swap_with_guest_id and swap_guest is None:
            raise NotFoundError(
                f"Swap guest '{req.swap_with_guest_id}' not found in event '{event_id}'."
            )

        if not guest.is_attending() and (req.target_table_id is not None or swap_guest is not None):
            v = HardViolation(
                id=f"declined-{guest.id}",
                severity=ViolationSeverity.HIGH,
                type=ViolationType.DECLINED_GUEST_SEATED,
                title=f"Declined guest '{guest.full_name}' cannot be seated",
                detail=f"'{guest.full_name}' has declined RSVP and cannot occupy a table.",
                guest_ids=[guest.id],
            )
            return ValidatePlacementResponse(is_valid=False, reason=v.detail, violations=[v])

        if swap_guest is not None and not swap_guest.is_attending():
            v = HardViolation(
                id=f"declined-{swap_guest.id}",
                severity=ViolationSeverity.HIGH,
                type=ViolationType.DECLINED_GUEST_SEATED,
                title=f"Declined guest '{swap_guest.full_name}' cannot be swapped",
                detail=f"'{swap_guest.full_name}' has declined RSVP and cannot occupy a table.",
                guest_ids=[swap_guest.id],
            )
            return ValidatePlacementResponse(is_valid=False, reason=v.detail, violations=[v])

        if req.target_table_id is not None and event.venue.get_table(req.target_table_id) is None:
            raise ValueError(f"Unknown table '{req.target_table_id}' in event venue.")

        plans = self._repo.list_plans(event_id)
        latest_valid = next((p for p in plans if p.status == SolverStatus.VALID), None)

        guest_assignments: dict[str, str | None] = {}
        for g in event.guests:
            if not g.is_attending():
                guest_assignments[g.id] = None
            elif req.current_guest_assignments is not None and g.id in req.current_guest_assignments:
                guest_assignments[g.id] = req.current_guest_assignments[g.id]
            elif g.assigned_table_id is not None:
                guest_assignments[g.id] = g.assigned_table_id
            elif latest_valid is not None:
                guest_assignments[g.id] = latest_valid.guest_assignments.get(g.id)
            else:
                guest_assignments[g.id] = None

        source_tid = guest_assignments.get(guest.id)
        target_tid: str | None = req.target_table_id

        if swap_guest is not None:
            tid_a = guest_assignments.get(guest.id)
            tid_b = guest_assignments.get(swap_guest.id)
            guest_assignments[guest.id] = tid_b
            guest_assignments[swap_guest.id] = tid_a
            affected_tables = {t for t in (tid_a, tid_b) if t}
            affected_guests = {guest.id, swap_guest.id}
        else:
            guest_assignments[guest.id] = target_tid
            affected_tables = {t for t in (source_tid, target_tid) if t}
            affected_guests = {guest.id}

        ctx = ProblemContext.build(event, mode=req.mode)
        affected_households = {
            ctx.guest_to_household[gid]
            for gid in affected_guests
            if gid in ctx.guest_to_household
        }

        household_assignments: dict[str, str | None] = {}
        for hh_id, spec in ctx.household_specs.items():
            tables_for_hh = {
                guest_assignments.get(g.id)
                for g in spec.attending_guests
                if guest_assignments.get(g.id) is not None
            }
            if len(tables_for_hh) == 1:
                household_assignments[hh_id] = next(iter(tables_for_hh))
            else:
                household_assignments[hh_id] = None

        report = validate_plan(
            event=event,
            household_assignments=household_assignments,
            guest_assignments=guest_assignments,
            mode=req.mode,
        )

        relevant_violations: list[HardViolation] = []
        for v in report.hard_violations:
            if (
                swap_guest is None
                and target_tid is None
                and v.id == f"unassigned-{guest.id}"
            ):
                continue
            if v.id.startswith("unassigned-") and not any(
                gid in affected_guests for gid in v.guest_ids
            ):
                continue

            if (
                any(gid in affected_guests for gid in v.guest_ids)
                or (v.table_id and v.table_id in affected_tables)
                or (v.household_id and v.household_id in affected_households)
            ):
                relevant_violations.append(v)

        if relevant_violations:
            return ValidatePlacementResponse(
                is_valid=False,
                reason=relevant_violations[0].detail or relevant_violations[0].title,
                violations=relevant_violations,
            )

        return ValidatePlacementResponse(is_valid=True, reason=None, violations=[])

    def repair_event_plan(
        self,
        event_id: str,
        req: RepairRequest,
        organiser: AuthenticatedOrganiser,
    ) -> RepairResponse:
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)

        if event.revision != req.expected_revision:
            raise RevisionConflictError(
                f"Stale repair request for event '{event_id}': expected revision "
                f"{req.expected_revision}, current revision is {event.revision}."
            )

        previous_plan = self._resolve_previous_plan(event_id, req)
        proposal, candidate_plan = repair_seating_plan(
            updated_event=event,
            previous_plan=previous_plan,
            mode=req.mode,
            seed=req.seed,
            time_budget_ms=req.time_budget_ms,
        )

        if (
            req.apply
            and proposal.status == SolverStatus.VALID
            and candidate_plan is not None
        ):
            saved_plan = self._repo.save_plan(
                event_id, candidate_plan, expected_revision=req.expected_revision
            )
            proposal.applied = True
            return RepairResponse(proposal=proposal, new_plan=saved_plan)

        if not req.apply:
            proposal.applied = False
        return RepairResponse(proposal=proposal, new_plan=candidate_plan)

    def restore_plan(
        self,
        event_id: str,
        plan_ref: str,
        expected_revision: int,
        organiser: AuthenticatedOrganiser,
    ) -> SeatingPlan:
        """Create a new immutable plan version restored from a prior version."""
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)

        if event.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale restore request for event '{event_id}': expected revision "
                f"{expected_revision}, current revision is {event.revision}."
            )

        source_plan = self._resolve_plan_ref(event_id, plan_ref)
        report = validate_plan(
            event=event,
            household_assignments=source_plan.household_assignments,
            guest_assignments=source_plan.guest_assignments,
            mode=source_plan.mode,
        )
        if not report.is_valid:
            raise ValueError(
                f"Cannot restore plan v{source_plan.version} directly because current event "
                f"constraints have changed ({report.summary}). Use /repair instead."
            )

        new_version = event.latest_plan_version + 1
        restored = source_plan.model_copy(
            update={
                "plan_id": f"plan-{uuid.uuid4().hex[:10]}",
                "version": new_version,
                "parent_plan_id": source_plan.plan_id,
                "parent_version": source_plan.version,
                "created_at": datetime.now(timezone.utc),
                "validation_report": report,
                "label": f"Restored from v{source_plan.version}",
                "source": "restore",
            }
        )
        return self._repo.save_plan(
            event_id, restored, expected_revision=expected_revision
        )

    def _resolve_previous_plan(self, event_id: str, req: RepairRequest) -> SeatingPlan:
        if req.previous_plan_id:
            plan = self._repo.get_plan(req.previous_plan_id)
            if plan.event_id != event_id:
                raise NotFoundError(
                    f"Plan '{req.previous_plan_id}' does not belong to event '{event_id}'."
                )
            return plan
        if req.previous_version is not None:
            return self._repo.get_plan_by_version(event_id, req.previous_version)

        plans = self._repo.list_plans(event_id)
        if not plans:
            raise NotFoundError(
                f"No existing seating plan found for event '{event_id}'. Run /solve first."
            )
        return plans[0]

    def list_plans(
        self, event_id: str, organiser: AuthenticatedOrganiser
    ) -> PlanListResponse:
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)
        plans = self._repo.list_plans(event_id)
        return PlanListResponse(event_id=event_id, total=len(plans), plans=plans)

    def get_plan(
        self, plan_id: str, organiser: AuthenticatedOrganiser
    ) -> SeatingPlan:
        plan = self._repo.get_plan(plan_id)
        event = self._repo.get_event(plan.event_id)
        authorize_event_access(event.owner_sub, organiser)
        return plan

    def _resolve_plan_ref(self, event_id: str, ref: str) -> SeatingPlan:
        cleaned = ref.strip()
        if cleaned.lower().startswith("v") and cleaned[1:].isdigit():
            return self._repo.get_plan_by_version(event_id, int(cleaned[1:]))
        if cleaned.isdigit():
            return self._repo.get_plan_by_version(event_id, int(cleaned))
        plan = self._repo.get_plan(cleaned)
        if plan.event_id != event_id:
            raise NotFoundError(f"Plan '{cleaned}' does not belong to event '{event_id}'.")
        return plan

    def diff_plans(
        self,
        event_id: str,
        plan_a_ref: str,
        plan_b_ref: str,
        organiser: AuthenticatedOrganiser,
    ) -> PlanDiffResponse:
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)

        plan_a = self._resolve_plan_ref(event_id, plan_a_ref)
        plan_b = self._resolve_plan_ref(event_id, plan_b_ref)

        tables_by_id = {
            t.id: t.name for t in (event.venue.tables if event.venue else [])
        }
        hh_by_id = {h.id: h for h in event.households}

        hhs_a = set(plan_a.household_assignments.keys())
        hhs_b = set(plan_b.household_assignments.keys())

        added = sorted(hhs_b - hhs_a)
        removed = sorted(hhs_a - hhs_b)
        common = sorted(hhs_a & hhs_b)

        moved: list[MovedHouseholdRecord] = []
        unchanged: list[str] = []

        for hid in common:
            old_tid = plan_a.household_assignments.get(hid)
            new_tid = plan_b.household_assignments.get(hid)
            if old_tid == new_tid:
                unchanged.append(hid)
            else:
                hh = hh_by_id.get(hid)
                moved.append(
                    MovedHouseholdRecord(
                        household_id=hid,
                        household_name=hh.name if hh else hid,
                        old_table_id=old_tid,
                        old_table_name=tables_by_id.get(old_tid) if old_tid else None,
                        new_table_id=new_tid,
                        new_table_name=tables_by_id.get(new_tid) if new_tid else None,
                        reason=f"Changed between v{plan_a.version} and v{plan_b.version}",
                        importance_weight=hh.importance_weight if hh else 1.0,
                    )
                )

        return PlanDiffResponse(
            event_id=event_id,
            plan_a_id=plan_a.plan_id,
            plan_a_version=plan_a.version,
            plan_b_id=plan_b.plan_id,
            plan_b_version=plan_b.version,
            moved_households=moved,
            added_households=added,
            removed_households=removed,
            unchanged_households=unchanged,
            hard_violations_a=len(plan_a.validation_report.hard_violations),
            hard_violations_b=len(plan_b.validation_report.hard_violations),
            soft_score_a=plan_a.soft_score.total_score,
            soft_score_b=plan_b.soft_score.total_score,
            soft_score_delta=round(
                plan_b.soft_score.total_score - plan_a.soft_score.total_score, 3
            ),
        )