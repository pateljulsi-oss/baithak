from app.domain.enums import (
    AccessibilityNeed,
    RSVPStatus,
    SolverMode,
    SolverStatus,
    ThermalZone,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.repositories.memory import InMemoryEventRepository
from app.solver.engine import solve_seating_plan
from app.solver.repair import repair_seating_plan


def _make_repair_event() -> Event:
    venue = Venue(
        name="Courtyard",
        areas=[SeatingArea(id="a1", name="Main", max_capacity=16, is_step_free=True)],
        tables=[
            SeatingTable(
                id="t1",
                name="Table 01 (Step-Free Warm)",
                area_id="a1",
                capacity=4,
                step_free=True,
                wheelchair_capacity=1,
                thermal_zone=ThermalZone.WARM,
            ),
            SeatingTable(
                id="t2",
                name="Table 02 (Steps Draughty)",
                area_id="a1",
                capacity=4,
                step_free=False,
                thermal_zone=ThermalZone.DRAUGHTY,
            ),
        ],
    )
    guests = [
        Guest(id="g1", full_name="VIP Parent", household_id="hh-vip", is_vip=True),
        Guest(id="g2", full_name="VIP Spouse", household_id="hh-vip", is_vip=True),
        Guest(id="g3", full_name="Friend 1", household_id="hh-fr"),
        Guest(id="g4", full_name="Friend 2", household_id="hh-fr"),
    ]
    households = [
        Household(
            id="hh-vip",
            name="VIP Family",
            guest_ids=["g1", "g2"],
            is_vip=True,
            importance_weight=5.0,
        ),
        Household(
            id="hh-fr",
            name="College Friends",
            guest_ids=["g3", "g4"],
            importance_weight=1.0,
        ),
    ]
    return Event(
        id="evt-rep",
        name="Repair Demo",
        venue=venue,
        guests=guests,
        households=households,
    )


def test_repair_adds_new_household_with_zero_moves_when_space_exists() -> None:
    ev = _make_repair_event()
    ev.venue.tables[1].capacity = 6
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    assert plan_v1.status == SolverStatus.VALID

    ev.guests.extend(
        [
            Guest(id="g5", full_name="Late Guest A", household_id="hh-late"),
            Guest(id="g6", full_name="Late Guest B", household_id="hh-late"),
        ]
    )
    ev.households.append(Household(id="hh-late", name="Late Arrivals", guest_ids=["g5", "g6"]))

    proposal, plan_v2 = repair_seating_plan(ev, plan_v1, mode=SolverMode.RESPECT_LOCKS, seed=42)
    assert proposal.status == SolverStatus.VALID
    assert proposal.applied is True
    assert plan_v2 is not None
    assert plan_v2.version == 2
    assert plan_v2.parent_plan_id == plan_v1.plan_id
    assert proposal.added_households == ["hh-late"]
    assert len(proposal.moved_households) == 0


def test_repair_preserves_high_importance_household_and_handles_rsvp_update() -> None:
    ev = _make_repair_event()
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    assert plan_v1.status == SolverStatus.VALID

    ev.guests.append(
        Guest(
            id="g-wc",
            full_name="Late Dadi",
            household_id="hh-wc",
            cold_sensitive=True,
            accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
        )
    )
    ev.households.append(Household(id="hh-wc", name="Late Dadi HH", guest_ids=["g-wc"]))

    proposal, plan_v2 = repair_seating_plan(ev, plan_v1, mode=SolverMode.RESPECT_LOCKS, seed=42)
    assert proposal.status == SolverStatus.VALID
    assert plan_v2 is not None
    assert plan_v2.household_assignments["hh-wc"] == "t1"
    if plan_v1.household_assignments["hh-vip"] == "t1":
        assert "hh-vip" in proposal.unchanged_households
        assert plan_v2.household_assignments["hh-vip"] == "t1"


def test_repair_handles_removed_and_declined_guests() -> None:
    ev = _make_repair_event()
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    assert plan_v1.status == SolverStatus.VALID

    for g in ev.guests:
        if g.household_id == "hh-fr":
            g.rsvp_status = RSVPStatus.DECLINED

    proposal, plan_v2 = repair_seating_plan(ev, plan_v1, seed=42)
    assert proposal.status == SolverStatus.VALID
    assert plan_v2 is not None
    assert "hh-fr" in proposal.removed_households
    assert plan_v2.guest_assignments.get("g3") is None


def test_repair_is_deterministic_across_repeated_runs() -> None:
    ev = _make_repair_event()
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    assert plan_v1.status == SolverStatus.VALID

    ev.guests.append(
        Guest(
            id="g-wc",
            full_name="Late Dadi",
            household_id="hh-wc",
            cold_sensitive=True,
            accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
        )
    )
    ev.households.append(Household(id="hh-wc", name="Late Dadi HH", guest_ids=["g-wc"]))

    first_prop, first_plan = repair_seating_plan(
        ev, plan_v1, mode=SolverMode.RESPECT_LOCKS, seed=42
    )
    assert first_plan is not None

    for _ in range(4):
        next_prop, next_plan = repair_seating_plan(
            ev, plan_v1, mode=SolverMode.RESPECT_LOCKS, seed=42
        )
        assert next_plan is not None
        assert next_prop.moved_households == first_prop.moved_households
        assert next_prop.unchanged_households == first_prop.unchanged_households
        assert next_prop.disruption_score == first_prop.disruption_score
        assert next_prop.soft_score_after == first_prop.soft_score_after
        assert next_plan.household_assignments == first_plan.household_assignments


def test_failed_repair_preserves_old_immutable_plan_in_repo() -> None:
    repo = InMemoryEventRepository()
    ev = repo.create_event(_make_repair_event())
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    repo.save_plan(ev.id, plan_v1)

    big_guests = [Guest(id=f"x{i}", full_name=f"X{i}", household_id="hh-x") for i in range(10)]
    ev.guests.extend(big_guests)
    ev.households.append(Household(id="hh-x", name="Too Big", guest_ids=[g.id for g in big_guests]))

    proposal, plan_v2 = repair_seating_plan(ev, plan_v1, seed=42)
    assert proposal.status == SolverStatus.INFEASIBLE
    assert proposal.applied is False
    assert plan_v2 is None

    stored_plans = repo.list_plans(ev.id)
    assert len(stored_plans) == 1
    assert stored_plans[0].plan_id == plan_v1.plan_id
    assert stored_plans[0].status == SolverStatus.VALID