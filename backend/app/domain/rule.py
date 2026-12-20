from pydantic import BaseModel, Field

from app.domain.enums import RulePriority, RuleType, ZoneProximity


class SeatingRule(BaseModel):
    """Hard constraint or soft seating preference configured by the organiser."""

    id: str = Field(..., min_length=1)
    type: RuleType
    title: str = Field(..., min_length=1)
    description: str = ""
    enabled: bool = True
    priority: RulePriority = RulePriority.REQUIRED
    weight: float = Field(default=1.0, ge=0.0, le=100.0)
    guest_ids: list[str] = Field(default_factory=list)
    household_ids: list[str] = Field(default_factory=list)
    target_proximity: ZoneProximity | None = None
    target_area_id: str | None = None
    min_distance: float | None = Field(default=None, ge=0.0)

    def is_hard(self) -> bool:
        """Required rules are strictly enforced and never downgraded to scoring weights."""
        return self.enabled and self.priority == RulePriority.REQUIRED