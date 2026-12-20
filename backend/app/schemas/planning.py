from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.domain.enums import SolverMode, SolverStatus
from app.domain.plan import (
    HardViolation,
    MovedHouseholdRecord,
    RepairProposal,
    SeatingPlan,
)


class SolveRequest(BaseModel):
    mode: SolverMode = SolverMode.RESPECT_LOCKS
    seed: int = Field(default=42, ge=0, le=2_147_483_647)
    time_budget_ms: int = Field(default=5000, ge=50, le=30000)
    expected_revision: int | None = Field(default=None, ge=1)
    label: str = ""

    model_config = {
        "json_schema_extra": {
            "example": {
                "mode": "respect_locks",
                "seed": 42,
                "time_budget_ms": 5000,
                "label": "Initial Banquet Optimization",
            }
        }
    }


class SolveJobAcceptedResponse(BaseModel):
    job_id: str
    event_id: str
    status: Literal["PENDING", "RUNNING", "COMPLETED", "FAILED"]
    poll_url: str


class JobStatusResponse(BaseModel):
    job_id: str
    event_id: str
    status: Literal["PENDING", "RUNNING", "COMPLETED", "FAILED"]
    mode: SolverMode
    seed: int
    created_at: datetime
    completed_at: datetime | None = None
    solver_status: SolverStatus | None = None
    plan_id: str | None = None
    plan_version: int | None = None
    error: str | None = None
    plan: SeatingPlan | None = None


class RepairRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    previous_plan_id: str | None = None
    previous_version: int | None = Field(default=None, ge=1)
    mode: SolverMode = SolverMode.RESPECT_LOCKS
    seed: int = Field(default=42, ge=0, le=2_147_483_647)
    time_budget_ms: int = Field(default=5000, ge=50, le=30000)
    apply: bool = True

    model_config = {
        "json_schema_extra": {
            "example": {
                "expected_revision": 4,
                "mode": "respect_locks",
                "seed": 42,
                "time_budget_ms": 5000,
                "apply": True,
            }
        }
    }


class RepairResponse(BaseModel):
    proposal: RepairProposal
    new_plan: SeatingPlan | None = None


class PlanListResponse(BaseModel):
    event_id: str
    total: int
    plans: list[SeatingPlan]


class PlanDiffResponse(BaseModel):
    event_id: str
    plan_a_id: str
    plan_a_version: int
    plan_b_id: str
    plan_b_version: int
    moved_households: list[MovedHouseholdRecord] = Field(default_factory=list)
    added_households: list[str] = Field(default_factory=list)
    removed_households: list[str] = Field(default_factory=list)
    unchanged_households: list[str] = Field(default_factory=list)
    hard_violations_a: int
    hard_violations_b: int
    soft_score_a: float
    soft_score_b: float
    soft_score_delta: float


class ValidatePlacementRequest(BaseModel):
    guest_id: str = Field(..., min_length=1)
    target_table_id: str | None = None
    swap_with_guest_id: str | None = None
    mode: SolverMode = SolverMode.RESPECT_LOCKS
    current_guest_assignments: dict[str, str | None] | None = None


class ValidatePlacementResponse(BaseModel):
    is_valid: bool
    reason: str | None = None
    violations: list[HardViolation] = Field(default_factory=list)