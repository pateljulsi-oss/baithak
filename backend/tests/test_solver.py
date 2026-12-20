import random

import pytest

from app.domain.enums import (
    AccessibilityNeed,
    RulePriority,
    RuleType,
    SolverMode,
    SolverStatus,
    ThermalZone,
    ZoneProximity,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.solver.engine import solve_seating_plan
from app.solver.validator import validate_plan


def _build_sample_event() -> Event:
    venue = Venue(
        name="Jagmandir Courtyard",
        areas=[
            SeatingArea(id="a-main", name="Main Courtyard", max_capacity=30, is_step_free=True),
            SeatingArea(id="a-terrace", name="Upper Terrace", max_capacity=12, is_step_free=False),
        ],
        tables=[
            SeatingTable(
                id="t-vip",
                name="VIP Warm",
                area_id="a-main",
                capacity=6,
                proximity=ZoneProximity.NEAR_STAGE,
                step_free=True,
                vip_reserved=True,
                thermal_zone=ThermalZone.WARM,
                near_heater=True,
                x=1.0,
                y=1.0,
            ),
            SeatingTable(
                id="t-mid",
                name="Central Neutral",
                area_id="a-main",
                capacity=6,
                proximity=ZoneProximity.CENTRAL_COURTYARD,
                step_free=True,
                thermal_zone=ThermalZone.NEUTRAL,
                x=5.0,
                y=2.0,
            ),
            SeatingTable(
                id="t-edge",
                name="Terrace Draughty",
                area_id="a-terrace",
                capacity=6,
                proximity=ZoneProximity.TERRACE_EDGE,
                step_free=False,
                thermal_zone=ThermalZone.DRAUGHTY,
                x=10.0,
                y=8.0,
            ),
        ],
    )
    guests = [
        Guest(
            id="g1",
            full_name="Dadi Gayatri",
            household_id="hh1",
            is_vip=True,
            cold_sensitive=True,
            accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
        ),
        Guest(id="g2", full_name="Rajendra", household_id="hh1", is_vip=True),
        Guest(id="g3", full_name="Rohan", household_id="hh2"),
        Guest(id="g4", full_name="Devika", household_id="hh2"),
        Guest(id="g5", full_name="Vikram", household_id="hh3"),
        Guest(id="g6", full_name="Prakash", household_id="hh4"),
    ]
    households = [
        Household(id="hh1", name="Singhania Core", guest_ids=["g1", "g2"], is_vip=True),
        Household(id="hh2", name="Friends", guest_ids=["g3", "g4"]),
        Household(id="hh3", name="Malhotra", guest_ids=["g5"]),
        Household(id="hh4", name="Sethi", guest_ids=["g6"]),
    ]
    rules = [
        SeatingRule(
            id="r-sep",
            type=RuleType.SEPARATE,
            title="Keep Vikram & Prakash apart",
            priority=RulePriority.REQUIRED,
            guest_ids=["g5", "g6"],
        )
    ]
    return Event(
        id="evt-solve",
        name="Solve Test",
        venue=venue,
        guests=guests,
        households=households,
        rules=rules,
    )


def test_solver_produces_valid_plan_and_respects_all_constraints() -> None:
    ev = _build_sample_event()
    plan = solve_seating_plan(ev, seed=42, time_budget_ms=3000)

    assert plan.status == SolverStatus.VALID
    assert plan.validation_report.is_valid is True
    assert plan.validation_report.hard_violations == []
    assert plan.assigned_households_count == 4
    assert plan.assigned_guests_count == 6
    assert plan.household_assignments["hh1"] == "t-vip"
    assert plan.household_assignments["hh3"] != plan.household_assignments["hh4"]
    assert len(plan.explanations) == 4


def test_solver_never_splits_oversized_household_and_reports_infeasible() -> None:
    ev = _build_sample_event()
    big_guests = [Guest(id=f"bg{i}", full_name=f"Member {i}", household_id="hh-big") for i in range(7)]
    ev.guests.extend(big_guests)
    ev.households.append(Household(id="hh-big", name="Giant Household", guest_ids=[g.id for g in big_guests]))

    plan = solve_seating_plan(ev, seed=42)
    assert plan.status == SolverStatus.INFEASIBLE
    assert plan.validation_report.is_valid is False
    assert any("Giant Household" in d for d in plan.diagnostics)


def test_solver_distinguishes_timeout_from_infeasible(monkeypatch: pytest.MonkeyPatch) -> None:
    ev = _build_sample_event()

    calls = {"n": 0}
    real_times = [0.0, 0.0, 10.0, 10.0, 10.0, 10.0]

    def fake_perf_counter() -> float:
        idx = min(calls["n"], len(real_times) - 1)
        calls["n"] += 1
        return real_times[idx]

    monkeypatch.setattr("app.solver.feasible.time.perf_counter", fake_perf_counter)

    plan = solve_seating_plan(ev, seed=42, time_budget_ms=10)
    assert plan.status == SolverStatus.TIMEOUT
    assert plan.status != SolverStatus.INFEASIBLE
    assert any("budget" in d.lower() for d in plan.diagnostics)


def test_solver_is_reproducible_with_same_seed() -> None:
    ev = _build_sample_event()
    plan_a = solve_seating_plan(ev, seed=1234, time_budget_ms=2000)
    plan_b = solve_seating_plan(ev, seed=1234, time_budget_ms=2000)

    assert plan_a.status == SolverStatus.VALID
    assert plan_a.household_assignments == plan_b.household_assignments
    assert plan_a.soft_score.total_score == plan_b.soft_score.total_score


def test_solver_reproducibility_across_input_order_permutations() -> None:
    baseline_ev = _build_sample_event()
    ref_plan = solve_seating_plan(baseline_ev, seed=42, time_budget_ms=3000)
    assert ref_plan.status == SolverStatus.VALID

    rng = random.Random(99)
    for _ in range(5):
        permuted = _build_sample_event()
        assert permuted.venue is not None
        rng.shuffle(permuted.venue.tables)
        rng.shuffle(permuted.households)
        rng.shuffle(permuted.guests)
        rng.shuffle(permuted.rules)

        candidate = solve_seating_plan(permuted, seed=42, time_budget_ms=3000)
        assert candidate.status == SolverStatus.VALID
        assert candidate.household_assignments == ref_plan.household_assignments
        assert candidate.guest_assignments == ref_plan.guest_assignments
        assert candidate.soft_score.model_dump() == ref_plan.soft_score.model_dump()


def test_required_area_zone_warm_and_heater_rules_enforced() -> None:
    ev = _build_sample_event()
    ev.rules.extend(
        [
            SeatingRule(
                id="r-req-area",
                type=RuleType.PREFER_AREA,
                title="Friends in Main Courtyard",
                priority=RulePriority.REQUIRED,
                household_ids=["hh2"],
                target_area_id="a-main",
            ),
            SeatingRule(
                id="r-req-warm",
                type=RuleType.PREFER_WARM_SEATING,
                title="Malhotra in Warm Zone",
                priority=RulePriority.REQUIRED,
                household_ids=["hh3"],
            ),
            SeatingRule(
                id="r-req-heater",
                type=RuleType.PREFER_HEATER_PROXIMITY,
                title="Malhotra near heater",
                priority=RulePriority.REQUIRED,
                household_ids=["hh3"],
            ),
        ]
    )

    plan = solve_seating_plan(ev, seed=42, time_budget_ms=3000)
    assert plan.status == SolverStatus.VALID
    assert plan.household_assignments["hh3"] == "t-vip"
    assert plan.household_assignments["hh2"] in ("t-vip", "t-mid")

    # Verify independent validator catches violation if hh3 is moved off heater/warm table
    bad_guests = dict(plan.guest_assignments)
    bad_guests["g5"] = "t-mid"
    bad_hh = dict(plan.household_assignments)
    bad_hh["hh3"] = "t-mid"
    report = validate_plan(ev, bad_hh, bad_guests, SolverMode.RESPECT_LOCKS)
    assert report.is_valid is False


def test_simulated_annealing_beats_or_matches_random_feasible_baseline() -> None:
    ev = _build_sample_event()
    ev.rules.append(
        SeatingRule(
            id="r-soft-stage",
            type=RuleType.PREFER_STAGE_ZONE,
            title="Friends near stage",
            priority=RulePriority.PREFERRED,
            weight=3.0,
            household_ids=["hh2"],
            target_proximity=ZoneProximity.NEAR_STAGE,
        )
    )
    baseline = solve_seating_plan(ev, seed=7, skip_annealing=True)
    optimized = solve_seating_plan(ev, seed=7, skip_annealing=False)

    assert baseline.status == SolverStatus.VALID
    assert optimized.status == SolverStatus.VALID
    assert optimized.soft_score.total_score >= baseline.soft_score.total_score

    bad_guests = dict(optimized.guest_assignments)
    bad_guests["g5"] = optimized.household_assignments["hh4"]
    bad_report = validate_plan(ev, optimized.household_assignments, bad_guests, SolverMode.RESPECT_LOCKS)
    assert bad_report.is_valid is False