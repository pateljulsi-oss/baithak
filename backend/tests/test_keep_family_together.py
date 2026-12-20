from app.domain.enums import RulePriority, RuleType, SolverStatus, ViolationType
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.solver.engine import solve_seating_plan
from app.solver.validator import validate_plan


def _two_table_event() -> Event:
    venue = Venue(
        name="Courtyard",
        areas=[SeatingArea(id="a1", name="Main", max_capacity=12)],
        tables=[
            SeatingTable(id="t1", name="Table 1", area_id="a1", capacity=4),
            SeatingTable(id="t2", name="Table 2", area_id="a1", capacity=4),
        ],
    )
    return Event(id="evt-fam", name="Family Rule Test", venue=venue)


def test_keep_family_together_explicit_households_group_successfully() -> None:
    ev = _two_table_event()
    ev.guests = [
        Guest(id="g1", full_name="A1", household_id="hh1", family_group="Kapoor"),
        Guest(id="g2", full_name="A2", household_id="hh1", family_group="Kapoor"),
        Guest(id="g3", full_name="B1", household_id="hh2", family_group="Kapoor"),
        Guest(id="g4", full_name="C1", household_id="hh3", family_group="Other"),
        Guest(id="g5", full_name="C2", household_id="hh3", family_group="Other"),
        Guest(id="g6", full_name="C3", household_id="hh3", family_group="Other"),
    ]
    ev.households = [
        Household(id="hh1", name="HH1", guest_ids=["g1", "g2"]),
        Household(id="hh2", name="HH2", guest_ids=["g3"]),
        Household(id="hh3", name="HH3", guest_ids=["g4", "g5", "g6"]),
    ]
    ev.rules = [
        SeatingRule(
            id="r-fam",
            type=RuleType.KEEP_FAMILY_TOGETHER,
            title="Keep hh1 & hh2 together",
            priority=RulePriority.REQUIRED,
            household_ids=["hh1", "hh2"],
        )
    ]

    plan = solve_seating_plan(ev, seed=42)
    assert plan.status == SolverStatus.VALID
    assert plan.guest_assignments["g1"] == plan.guest_assignments["g2"] == plan.guest_assignments["g3"]


def test_global_keep_family_together_enforces_explicit_households_without_merging_strings() -> None:
    ev = _two_table_event()
    # Two separate households sharing family_group="Singhania" (3 + 3 = 6 seats > max table capacity 4)
    # Must NOT be merged by family_group string, yet each household stays intact!
    ev.guests = [
        Guest(id="g1", full_name="H1-1", household_id="hh1", family_group="Singhania"),
        Guest(id="g2", full_name="H1-2", household_id="hh1", family_group="Singhania"),
        Guest(id="g3", full_name="H1-3", household_id="hh1", family_group="Singhania"),
        Guest(id="g4", full_name="H2-1", household_id="hh2", family_group="Singhania"),
        Guest(id="g5", full_name="H2-2", household_id="hh2", family_group="Singhania"),
        Guest(id="g6", full_name="H2-3", household_id="hh2", family_group="Singhania"),
    ]
    ev.households = [
        Household(id="hh1", name="Singhania Branch A", guest_ids=["g1", "g2", "g3"], enforce_integrity=False),
        Household(id="hh2", name="Singhania Branch B", guest_ids=["g4", "g5", "g6"], enforce_integrity=False),
    ]
    ev.rules = [
        SeatingRule(
            id="r-global-fam",
            type=RuleType.KEEP_FAMILY_TOGETHER,
            title="Keep all explicit households together",
            priority=RulePriority.REQUIRED,
        )
    ]

    plan = solve_seating_plan(ev, seed=42)
    assert plan.status == SolverStatus.VALID
    assert plan.guest_assignments["g1"] == plan.guest_assignments["g2"] == plan.guest_assignments["g3"]
    assert plan.guest_assignments["g4"] == plan.guest_assignments["g5"] == plan.guest_assignments["g6"]
    assert plan.guest_assignments["g1"] != plan.guest_assignments["g4"]

    # Independent validator catches if global rule is violated by splitting hh1
    bad_guests = dict(plan.guest_assignments)
    bad_guests["g3"] = plan.guest_assignments["g4"]
    report = validate_plan(ev, plan.household_assignments, bad_guests)
    assert report.is_valid is False
    assert ViolationType.HOUSEHOLD_SPLIT in {v.type for v in report.hard_violations}


def test_keep_family_together_oversized_group_never_splits_and_returns_infeasible() -> None:
    ev = _two_table_event()
    # 5 guests linked via KEEP_FAMILY_TOGETHER while max table capacity is 4
    ev.guests = [Guest(id=f"g{i}", full_name=f"G{i}", household_id=f"hh{i}") for i in range(1, 6)]
    ev.households = [
        Household(id=f"hh{i}", name=f"HH{i}", guest_ids=[f"g{i}"]) for i in range(1, 6)
    ]
    ev.rules = [
        SeatingRule(
            id="r-big-fam",
            type=RuleType.KEEP_FAMILY_TOGETHER,
            title="5-person required group",
            priority=RulePriority.REQUIRED,
            guest_ids=["g1", "g2", "g3", "g4", "g5"],
        )
    ]

    plan = solve_seating_plan(ev, seed=42)
    assert plan.status == SolverStatus.INFEASIBLE
    assert plan.validation_report.is_valid is False
    assert plan.assigned_guests_count == 0


def test_keep_family_together_conflicting_with_separate_returns_infeasible() -> None:
    ev = _two_table_event()
    ev.guests = [
        Guest(id="g1", full_name="A", household_id="hh1"),
        Guest(id="g2", full_name="B", household_id="hh2"),
    ]
    ev.households = [
        Household(id="hh1", name="HH1", guest_ids=["g1"]),
        Household(id="hh2", name="HH2", guest_ids=["g2"]),
    ]
    ev.rules = [
        SeatingRule(
            id="r-fam",
            type=RuleType.KEEP_FAMILY_TOGETHER,
            title="Group A & B",
            priority=RulePriority.REQUIRED,
            household_ids=["hh1", "hh2"],
        ),
        SeatingRule(
            id="r-sep",
            type=RuleType.SEPARATE,
            title="Separate A & B",
            priority=RulePriority.REQUIRED,
            guest_ids=["g1", "g2"],
        ),
    ]

    plan = solve_seating_plan(ev, seed=42)
    assert plan.status == SolverStatus.INFEASIBLE
    assert any("contradictory" in d.lower() for d in plan.diagnostics)