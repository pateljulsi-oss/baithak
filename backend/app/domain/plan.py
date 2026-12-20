from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

from app.domain.enums import (
    SolverMode,
    SolverStatus,
    ThermalZone,
    ViolationSeverity,
    ViolationType,
)


class HardViolation(BaseModel):
    """A concrete hard-constraint violation caught by the independent validator."""

    id: str
    severity: ViolationSeverity = ViolationSeverity.HIGH
    type: ViolationType
    title: str
    detail: str
    rule_id: str | None = None
    table_id: str | None = None
    household_id: str | None = None
    guest_ids: list[str] = Field(default_factory=list)


class ValidationReport(BaseModel):
    """Independent post-solve verification report."""

    is_valid: bool
    hard_violations: list[HardViolation] = Field(default_factory=list)
    checked_constraints: list[str] = Field(default_factory=list)
    summary: str = ""


class SoftScoreBreakdown(BaseModel):
    """Transparent breakdown of soft comfort and social preference objectives."""

    total_score: float = 0.0
    warmth_score: float = 0.0
    heater_proximity_score: float = 0.0
    vip_stage_score: float = 0.0
    social_preference_score: float = 0.0
    preferred_area_score: float = 0.0
    keep_apart_distance_score: float = 0.0
    balance_score: float = 0.0
    disruption_penalty: float = 0.0


class HouseholdExplanation(BaseModel):
    """Human-readable reason why a household was seated at its assigned table."""

    household_id: str
    household_name: str
    assigned_table_id: str | None = None
    assigned_table_name: str | None = None
    guest_ids: list[str] = Field(default_factory=list)
    reasons: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class TableAssignmentSummary(BaseModel):
    """Structured per-table occupancy, clearance, and thermal comfort summary."""

    table_id: str
    table_name: str
    area_id: str
    thermal_zone: ThermalZone
    step_free: bool
    capacity: int
    wheelchair_capacity: int
    occupied_units: int
    remaining_units: int
    wheelchair_used: int
    household_ids: list[str] = Field(default_factory=list)
    guest_ids: list[str] = Field(default_factory=list)


class UnassignedEntity(BaseModel):
    """Records an unplaced household or guest along with the diagnostic reason."""

    entity_type: Literal["household", "guest"]
    entity_id: str
    name: str
    reason: str


class SeatingPlan(BaseModel):
    """Immutable versioned seating plan produced by the solver or repair engine."""

    plan_id: str
    event_id: str
    version: int = Field(..., ge=1)
    parent_plan_id: str | None = None
    parent_version: int | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    mode: SolverMode = SolverMode.RESPECT_LOCKS
    status: SolverStatus
    seed: int = 42
    runtime_ms: float = 0.0
    household_assignments: dict[str, str | None] = Field(default_factory=dict)
    guest_assignments: dict[str, str | None] = Field(default_factory=dict)
    table_summaries: list[TableAssignmentSummary] = Field(default_factory=list)
    validation_report: ValidationReport
    soft_score: SoftScoreBreakdown = Field(default_factory=SoftScoreBreakdown)
    explanations: list[HouseholdExplanation] = Field(default_factory=list)
    assigned_households_count: int = 0
    assigned_guests_count: int = 0
    unassigned_entities: list[UnassignedEntity] = Field(default_factory=list)
    diagnostics: list[str] = Field(default_factory=list)
    label: str = ""
    source: Literal["solver", "repair", "manual", "restore"] = "solver"


class MovedHouseholdRecord(BaseModel):
    """Tracks a household moved during late-RSVP repair."""

    household_id: str
    household_name: str
    old_table_id: str | None = None
    old_table_name: str | None = None
    new_table_id: str | None = None
    new_table_name: str | None = None
    reason: str = ""
    importance_weight: float = 1.0


class RepairProposal(BaseModel):
    """Detailed comparison between the previous approved plan and a repaired plan."""

    repair_id: str
    event_id: str
    previous_plan_id: str | None = None
    previous_version: int | None = None
    new_plan_id: str | None = None
    new_version: int | None = None
    status: SolverStatus
    moved_households: list[MovedHouseholdRecord] = Field(default_factory=list)
    added_households: list[str] = Field(default_factory=list)
    removed_households: list[str] = Field(default_factory=list)
    unchanged_households: list[str] = Field(default_factory=list)
    hard_violations_before: int = 0
    hard_violations_after: int = 0
    soft_score_before: float = 0.0
    soft_score_after: float = 0.0
    disruption_score: float = 0.0
    runtime_ms: float = 0.0
    applied: bool = False
    notes: str = ""