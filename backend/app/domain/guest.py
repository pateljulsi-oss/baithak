from pydantic import BaseModel, Field, model_validator

from app.domain.enums import (
    AccessibilityNeed,
    AgeGroup,
    GuestCategory,
    RSVPStatus,
    SeatingPreference,
)


class Guest(BaseModel):
    """Individual wedding guest with comfort, accessibility, and RSVP details."""

    id: str = Field(..., min_length=1)
    full_name: str = Field(..., min_length=1)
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
    seat_units: int | None = Field(
        default=None,
        ge=1,
        le=4,
        description="Seat capacity units occupied (wheelchair users default to 2 for clearance).",
    )
    companion_guest_id: str | None = None
    seating_preference: SeatingPreference = SeatingPreference.NO_PREFERENCE
    notes: str | None = None
    assigned_table_id: str | None = None
    locked_seat: bool = False

    @model_validator(mode="after")
    def normalize_derived_flags(self) -> "Guest":
        if self.is_elderly is None:
            self.is_elderly = self.age_group == AgeGroup.ELDER
        if self.is_child is None:
            self.is_child = self.age_group == AgeGroup.CHILD
        if self.seat_units is None:
            self.seat_units = (
                2 if self.accessibility == AccessibilityNeed.WHEELCHAIR_ACCESS else 1
            )
        if self.rsvp_status == RSVPStatus.DECLINED:
            self.assigned_table_id = None
            self.locked_seat = False
        return self

    def is_attending(self) -> bool:
        return self.rsvp_status != RSVPStatus.DECLINED

    def requires_step_free(self) -> bool:
        return self.accessibility in (
            AccessibilityNeed.WHEELCHAIR_ACCESS,
            AccessibilityNeed.STEP_FREE_SEATING,
        )

    def requires_wheelchair_slot(self) -> bool:
        return self.accessibility == AccessibilityNeed.WHEELCHAIR_ACCESS


class Household(BaseModel):
    """Explicit household/party unit whose members belong together."""

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    guest_ids: list[str] = Field(default_factory=list)
    enforce_integrity: bool = True
    pinned_table_id: str | None = None
    is_vip: bool = False
    importance_weight: float = Field(default=1.0, ge=0.1, le=10.0)
    notes: str = ""