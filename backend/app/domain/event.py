from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.domain.enums import SolverMode, SolverStatus
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import Venue


class Event(BaseModel):
    """Top-level wedding/celebration aggregate with ownership and revision tracking."""

    id: str = Field(..., min_length=1)
    owner_sub: str = ""
    name: str = Field(..., min_length=1)
    event_date: str = ""
    city: str = ""
    couple_names: str = ""
    revision: int = Field(default=1, ge=1)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    venue: Venue | None = None
    households: list[Household] = Field(default_factory=list)
    guests: list[Guest] = Field(default_factory=list)
    rules: list[SeatingRule] = Field(default_factory=list)
    latest_plan_version: int = Field(default=0, ge=0)
    public_lookup_enabled: bool = False
    public_lookup_token_hash: str | None = None

    @model_validator(mode="after")
    def validate_unique_ids(self) -> "Event":
        guest_ids = [g.id for g in self.guests]
        if len(guest_ids) != len(set(guest_ids)):
            raise ValueError("Duplicate guest IDs are not allowed within an event.")

        household_ids = [h.id for h in self.households]
        if len(household_ids) != len(set(household_ids)):
            raise ValueError("Duplicate household IDs are not allowed within an event.")

        rule_ids = [r.id for r in self.rules]
        if len(rule_ids) != len(set(rule_ids)):
            raise ValueError("Duplicate rule IDs are not allowed within an event.")

        return self

    def get_guest(self, guest_id: str) -> Guest | None:
        return next((g for g in self.guests if g.id == guest_id), None)

    def get_household(self, household_id: str) -> Household | None:
        return next((h for h in self.households if h.id == household_id), None)

    def get_attending_guests(self) -> list[Guest]:
        return [g for g in self.guests if g.is_attending()]


class SolveJob(BaseModel):
    """Tracks an asynchronous seating optimization job."""

    job_id: str = Field(..., min_length=1)
    event_id: str = Field(..., min_length=1)
    status: Literal["PENDING", "RUNNING", "COMPLETED", "FAILED"] = "PENDING"
    mode: SolverMode = SolverMode.RESPECT_LOCKS
    seed: int = 42
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    completed_at: datetime | None = None
    plan_id: str | None = None
    plan_version: int | None = None
    solver_status: SolverStatus | None = None
    error: str | None = None