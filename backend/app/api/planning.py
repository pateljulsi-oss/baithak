import os

from fastapi import APIRouter, BackgroundTasks, Depends, status
from pydantic import BaseModel, Field

from app.config import get_settings
from app.core.auth import AuthenticatedOrganiser, get_current_organiser
from app.domain.plan import SeatingPlan
from app.repositories.factory import get_repository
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
from app.services.planning_service import PlanningService

router = APIRouter(tags=["Optimization, Repair & Plans"])


class RestorePlanRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)


def get_planning_service() -> PlanningService:
    return PlanningService(get_repository())


@router.post(
    "/events/{event_id}/solve",
    response_model=SolveJobAcceptedResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start an asynchronous seating optimization job (owner only)",
)
def solve_event(
    event_id: str,
    payload: SolveRequest,
    background_tasks: BackgroundTasks,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> SolveJobAcceptedResponse:
    settings = get_settings()
    accepted = service.enqueue_solve_job(
        event_id=event_id,
        req=payload,
        organiser=organiser,
        api_prefix=settings.api_v1_prefix,
    )

    # Deployed AWS Lambda with Step Functions: trigger true parallel multi-seed state machine
    if settings.step_functions_state_machine_arn:
        try:
            service.start_step_functions_solve(
                job_id=accepted.job_id,
                event_id=event_id,
                req=payload,
                state_machine_arn=settings.step_functions_state_machine_arn,
            )
            return accepted
        except Exception as exc:
            service.fail_solve_job(
                accepted.job_id, f"Failed to start Step Functions workflow: {exc}"
            )
            raise

    # SAM Local Lambda fallback (without AWS Step Functions endpoint) executes single-seed inline
    if os.getenv("AWS_LAMBDA_FUNCTION_NAME"):
        service.execute_solve_job(accepted.job_id, payload)
        done = service.get_job_status(accepted.job_id, organiser=organiser)
        return SolveJobAcceptedResponse(
            job_id=accepted.job_id,
            event_id=accepted.event_id,
            status=done.status,
            poll_url=accepted.poll_url,
        )

    # Local FastAPI development mode uses in-process BackgroundTasks (not Step Functions)
    background_tasks.add_task(service.execute_solve_job, accepted.job_id, payload)
    return accepted


@router.post(
    "/events/{event_id}/validate-placement",
    response_model=ValidatePlacementResponse,
    summary="Validate a manual seating placement or swap against all hard constraints (owner only)",
)
def validate_manual_placement(
    event_id: str,
    payload: ValidatePlacementRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> ValidatePlacementResponse:
    return service.validate_manual_placement(event_id, payload, organiser=organiser)


@router.get(
    "/jobs/{job_id}",
    response_model=JobStatusResponse,
    summary="Poll optimization job status and retrieve completed plan (owner only)",
)
def get_job_status(
    job_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> JobStatusResponse:
    return service.get_job_status(job_id, organiser=organiser)


@router.post(
    "/events/{event_id}/repair",
    response_model=RepairResponse,
    summary="Repair an existing seating plan after late RSVP or constraint changes (owner only)",
)
def repair_event(
    event_id: str,
    payload: RepairRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> RepairResponse:
    return service.repair_event_plan(event_id, payload, organiser=organiser)


@router.get(
    "/events/{event_id}/plans",
    response_model=PlanListResponse,
    summary="List all immutable seating plan versions for an event (owner only)",
)
def list_event_plans(
    event_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> PlanListResponse:
    return service.list_plans(event_id, organiser=organiser)


@router.get(
    "/plans/{plan_id}",
    response_model=SeatingPlan,
    summary="Retrieve a specific seating plan with explanations and validation report (owner only)",
)
def get_plan(
    plan_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> SeatingPlan:
    return service.get_plan(plan_id, organiser=organiser)


@router.post(
    "/events/{event_id}/plans/{plan_ref}/restore",
    response_model=SeatingPlan,
    summary="Restore a previous plan as a new immutable version (owner only)",
)
def restore_event_plan(
    event_id: str,
    plan_ref: str,
    payload: RestorePlanRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> SeatingPlan:
    return service.restore_plan(
        event_id=event_id,
        plan_ref=plan_ref,
        expected_revision=payload.expected_revision,
        organiser=organiser,
    )


@router.get(
    "/events/{event_id}/plans/{plan_a}/diff/{plan_b}",
    response_model=PlanDiffResponse,
    summary="Compare two seating plan versions (owner only)",
)
def diff_event_plans(
    event_id: str,
    plan_a: str,
    plan_b: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: PlanningService = Depends(get_planning_service),
) -> PlanDiffResponse:
    return service.diff_plans(event_id, plan_a, plan_b, organiser=organiser)