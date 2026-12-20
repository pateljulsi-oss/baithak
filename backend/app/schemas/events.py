from pydantic import BaseModel, Field

from app.domain.enums import (
    AccessibilityNeed,
    AgeGroup,
    GuestCategory,
    RSVPStatus,
    RulePriority,
    RuleType,
    SeatingPreference,
    ZoneProximity,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import Venue


class ErrorResponse(BaseModel):
    """Consistent structured JSON error returned by the API."""

    error_code: str
    message: str
    details: list[str] = Field(default_factory=list)


class CreateEventRequest(BaseModel):
    id: str | None = None
    name: str = Field(..., min_length=1, max_length=150)
    event_date: str = ""
    city: str = ""
    couple_names: str = ""


class UpdateVenueRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    venue: Venue


class GuestInput(BaseModel):
    id: str | None = None
    full_name: str = Field(..., min_length=1, max_length=120)
    title: str | None = None
    category: GuestCategory = GuestCategory.BRIDE_FAMILY
    household_id: str | None = None
    family_group: str = ""
    wedding_side: str | None = None
    age_group: AgeGroup = AgeGroup.ADULT
    is_elderly: bool | None = None
    is_child: bool | None = None
    cold_sensitive: bool = False
    is_vip: bool = False
    rsvp_status: RSVPStatus = RSVPStatus.CONFIRMED
    dietary: str = "Vegetarian"
    accessibility: AccessibilityNeed = AccessibilityNeed.NONE
    seat_units: int | None = Field(default=None, ge=1, le=4)
    companion_guest_id: str | None = None
    seating_preference: SeatingPreference = SeatingPreference.NO_PREFERENCE
    notes: str | None = None
    assigned_table_id: str | None = None
    locked_seat: bool = False


class HouseholdInput(BaseModel):
    id: str | None = None
    name: str = Field(..., min_length=1, max_length=120)
    enforce_integrity: bool = True
    pinned_table_id: str | None = None
    is_vip: bool = False
    importance_weight: float = Field(default=1.0, ge=0.1, le=10.0)
    notes: str = ""
    guests: list[GuestInput] = Field(default_factory=list)


class UpsertHouseholdsRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    import_id: str | None = Field(default=None, min_length=1, max_length=100)
    households: list[HouseholdInput] = Field(default_factory=list)
    guests: list[GuestInput] = Field(default_factory=list)


class CsvImportRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    import_id: str | None = Field(default=None, min_length=1, max_length=100)
    csv_text: str = Field(..., min_length=1, max_length=500_000)


class UpdateHouseholdRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    name: str | None = None
    enforce_integrity: bool | None = None
    pinned_table_id: str | None = None
    clear_pin: bool = False
    is_vip: bool | None = None
    importance_weight: float | None = Field(default=None, ge=0.1, le=10.0)
    notes: str | None = None
    guests: list[GuestInput] = Field(default_factory=list)


class CreateRuleRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)
    id: str | None = None
    type: RuleType
    title: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    enabled: bool = True
    priority: RulePriority = RulePriority.REQUIRED
    weight: float = Field(default=1.0, ge=0.0, le=100.0)
    guest_ids: list[str] = Field(default_factory=list)
    household_ids: list[str] = Field(default_factory=list)
    target_proximity: ZoneProximity | None = None
    target_area_id: str | None = None
    min_distance: float | None = Field(default=None, ge=0.0)


class EventListResponse(BaseModel):
    events: list[Event]
    total: int
    limit: int
    offset: int


class HouseholdsResponse(BaseModel):
    event_id: str
    revision: int
    households: list[Household]
    guests: list[Guest]


class RulesResponse(BaseModel):
    event_id: str
    revision: int
    rules: list[SeatingRule]