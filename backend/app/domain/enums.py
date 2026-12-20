from enum import StrEnum


class ThermalZone(StrEnum):
    WARM = "warm"
    NEUTRAL = "neutral"
    DRAUGHTY = "draughty"


class TableShape(StrEnum):
    ROUND = "round"
    RECTANGULAR = "rectangular"
    ROYAL = "royal"


class ZoneProximity(StrEnum):
    NEAR_STAGE = "Near Stage"
    CENTRAL_COURTYARD = "Central Courtyard"
    QUIET_PAVILION = "Quiet Pavilion"
    TERRACE_EDGE = "Terrace Edge"


class AreaAmbience(StrEnum):
    OPEN_COURTYARD = "Open Courtyard"
    COVERED_PAVILION = "Covered Pavilion"
    HERITAGE_HALL = "Heritage Hall"
    GARDEN_LAWN = "Garden Lawn"


class RSVPStatus(StrEnum):
    CONFIRMED = "Confirmed"
    PENDING = "Pending"
    DECLINED = "Declined"


class GuestCategory(StrEnum):
    BRIDE_FAMILY = "Bride Family"
    GROOM_FAMILY = "Groom Family"
    CLOSE_FRIENDS = "Close Friends"
    ELDERS_DIGNITARIES = "Elders & Dignitaries"
    EXTENDED_RELATIVES = "Extended Relatives"


class AgeGroup(StrEnum):
    ELDER = "Elder (65+)"
    ADULT = "Adult"
    YOUNG_ADULT = "Young Adult"
    CHILD = "Child"


class AccessibilityNeed(StrEnum):
    NONE = "None"
    WHEELCHAIR_ACCESS = "Wheelchair Access"
    STEP_FREE_SEATING = "Step-Free Seating"
    HEARING_ASSISTANCE = "Hearing Assistance (Near Stage)"
    QUIET_CORNER = "Quiet Corner (Low Sound)"


class SeatingPreference(StrEnum):
    NO_PREFERENCE = "No Preference"
    NEAR_MANDAP_STAGE = "Near Mandap / Stage"
    QUIET_COURTYARD_ZONE = "Quiet Courtyard Zone"
    NEAR_FAMILY_ELDERS = "Near Family Elders"
    AISLE_ACCESS = "Aisle Access"


class RuleType(StrEnum):
    # Frontend-compatible rule types
    KEEP_FAMILY_TOGETHER = "keep_family_together"
    KEEP_TOGETHER = "keep_together"
    SEPARATE = "separate"
    ELDERLY_PRIORITY = "elderly_priority"
    ACCESSIBILITY_PRIORITY = "accessibility_priority"
    PREFER_STAGE_ZONE = "prefer_stage_zone"

    # Explicit backend domain rule types
    KEEP_HOUSEHOLD_TOGETHER = "keep_household_together"
    COMPANION_REQUIRED = "companion_required"
    COLD_SENSITIVE_AWAY_FROM_DRAUGHTY = "cold_sensitive_away_from_draughty"
    PREFER_WARM_SEATING = "prefer_warm_seating"
    PREFER_HEATER_PROXIMITY = "prefer_heater_proximity"
    VIP_STAGE_PROXIMITY = "vip_stage_proximity"
    PREFER_AREA = "prefer_area"
    BALANCED_COMPOSITION = "balanced_composition"


class RulePriority(StrEnum):
    REQUIRED = "Required"
    PREFERRED = "Preferred"


class SolverMode(StrEnum):
    RESPECT_LOCKS = "respect_locks"
    FULL_REOPTIMIZE = "full_reoptimize"


class SolverStatus(StrEnum):
    VALID = "VALID"
    INFEASIBLE = "INFEASIBLE"
    TIMEOUT = "TIMEOUT"
    INVALID_INPUT = "INVALID_INPUT"


class ViolationSeverity(StrEnum):
    HIGH = "High"
    MEDIUM = "Medium"


class ViolationType(StrEnum):
    CAPACITY_EXCEEDED = "capacity_exceeded"
    WHEELCHAIR_CLEARANCE_EXCEEDED = "wheelchair_clearance_exceeded"
    HOUSEHOLD_SPLIT = "household_split"
    SEPARATION_VIOLATION = "separation_violation"
    KEEP_TOGETHER_SPLIT = "keep_together_split"
    ACCESSIBILITY_MISMATCH = "accessibility_mismatch"
    COMPANION_SEPARATED = "companion_separated"
    COLD_SENSITIVE_IN_DRAUGHTY = "cold_sensitive_in_draughty"
    PINNED_PLACEMENT_VIOLATED = "pinned_placement_violated"
    DECLINED_GUEST_SEATED = "declined_guest_seated"