from app.domain.enums import (
    AccessibilityNeed,
    RSVPStatus,
    RulePriority,
    RuleType,
    SolverStatus,
    ThermalZone,
    ViolationType,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.solver.validator import run_preflight_checks, validate_plan


def _base_event() -> Event:
    venue = Venue(
        name="Jagmandir",
        areas=[SeatingArea(id="a1", name="Courtyard", max_capacity=20, is_step_free=True)],
        tables=[
            SeatingTable(
                id="t-warm",
                name="Warm Step-Free",
                area_id="a1",
                capacity=4,
                step_free=True,
                wheelchair_capacity=1,
                thermal_zone=ThermalZone.WARM,
            ),
            SeatingTable(
                id="t-draught",
                name="Draughty Terrace",
                area_id="a1",
                capacity=4,
                step_free=False,
                thermal_zone=ThermalZone.DRAUGHTY,
            ),
        ],
    )
    return Event(id="evt-1", name="Test Wedding", venue=venue)


def test_validator_passes_clean_plan() -> None:
    ev = _base_event()
    ev.guests = [
        Guest(id="g1", full_name="Dadi", household_id="hh1", cold_sensitive=True, accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS),
        Guest(id="g2", full_name="Aarav", household_id="hh1"),
    ]
    ev.households = [Household(id="hh1", name="Core", guest_ids=["g1", "g2"])]

    report = validate_plan(ev, {"hh1": "t-warm"}, {"g1": "t-warm", "g2": "t-warm"})
    assert report.is_valid is True
    assert report.hard_violations == []


def test_validator_catches_wheelchair_clearance_and_capacity() -> None:
    ev = _base_event()
    # 2 wheelchair guests = 4 seat units, but t-warm only allows 1 wheelchair_capacity
    ev.guests = [
        Guest(id="g1", full_name="Guest 1", household_id="hh1", accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS),
        Guest(id="g2", full_name="Guest 2", household_id="hh1", accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS),
        Guest(id="g3", full_name="Guest 3", household_id="hh1"),
    ]
    ev.households = [Household(id="hh1", name="Big", guest_ids=["g1", "g2", "g3"])]

    report = validate_plan(
        ev,
        {"hh1": "t-warm"},
        {"g1": "t-warm", "g2": "t-warm", "g3": "t-warm"},
    )
    types = {v.type for v in report.hard_violations}
    assert report.is_valid is False
    assert ViolationType.CAPACITY_EXCEEDED in types
    assert ViolationType.WHEELCHAIR_CLEARANCE_EXCEEDED in types


def test_validator_catches_step_free_and_cold_sensitive_and_declined() -> None:
    ev = _base_event()
    ev.guests = [
        Guest(id="g1", full_name="Elder Cold", household_id="hh1", cold_sensitive=True, accessibility=AccessibilityNeed.STEP_FREE_SEATING),
        Guest(id="g2", full_name="Declined Guest", household_id="hh1", rsvp_status=RSVPStatus.DECLINED),
    ]
    ev.households = [Household(id="hh1", name="HH1", guest_ids=["g1", "g2"])]

    report = validate_plan(
        ev,
        {"hh1": "t-draught"},
        {"g1": "t-draught", "g2": "t-draught"},
    )
    types = {v.type for v in report.hard_violations}
    assert ViolationType.ACCESSIBILITY_MISMATCH in types
    assert ViolationType.COLD_SENSITIVE_IN_DRAUGHTY in types
    assert ViolationType.DECLINED_GUEST_SEATED in types


def test_validator_catches_household_split_keep_apart_companion_and_pin() -> None:
    ev = _base_event()
    ev.guests = [
        Guest(id="g1", full_name="A", household_id="hh1", companion_guest_id="g3"),
        Guest(id="g2", full_name="B", household_id="hh1"),
        Guest(id="g3", full_name="C", household_id="hh2"),
    ]
    ev.households = [
        Household(id="hh1", name="HH1", guest_ids=["g1", "g2"], pinned_table_id="t-warm"),
        Household(id="hh2", name="HH2", guest_ids=["g3"]),
    ]
    ev.rules = [
        SeatingRule(
            id="r1",
            type=RuleType.SEPARATE,
            title="Keep A & B apart",
            priority=RulePriority.REQUIRED,
            guest_ids=["g1", "g2"],
        )
    ]

    report = validate_plan(
        ev,
        {"hh1": "t-draught", "hh2": "t-warm"},
        {"g1": "t-draught", "g2": "t-draught", "g3": "t-warm"},
    )
    types = {v.type for v in report.hard_violations}
    assert ViolationType.SEPARATION_VIOLATION in types
    assert ViolationType.PINNED_PLACEMENT_VIOLATED in types
    assert ViolationType.KEEP_TOGETHER_SPLIT in types

    split_report = validate_plan(
        ev,
        {"hh1": "t-warm", "hh2": "t-warm"},
        {"g1": "t-warm", "g2": "t-draught", "g3": "t-warm"},
    )
    assert ViolationType.HOUSEHOLD_SPLIT in {v.type for v in split_report.hard_violations}


def test_preflight_detects_infeasible_cold_sensitive_and_missing_venue() -> None:
    no_venue = Event(id="e0", name="No Venue")
    res0 = run_preflight_checks(no_venue)
    assert res0.status_override == SolverStatus.INVALID_INPUT

    ev = _base_event()
    # Keep only draughty table
    ev.venue.tables = [ev.venue.tables[1]]
    ev.guests = [Guest(id="g1", full_name="Cold Guest", household_id="hh1", cold_sensitive=True)]
    ev.households = [Household(id="hh1", name="Cold HH", guest_ids=["g1"])]

    res1 = run_preflight_checks(ev)
    assert res1.status_override == SolverStatus.INFEASIBLE
    assert any("Cold HH" in d for d in res1.diagnostics)