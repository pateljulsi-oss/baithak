from app.domain.enums import SolverMode, SolverStatus
from app.domain.guest import Guest, Household
from app.solver.engine import solve_seating_plan
from app.solver.repair import repair_seating_plan
from scripts.benchmark_scale import generate_synthetic_wedding


def test_400_guest_synthetic_scale_and_baseline_comparison() -> None:
    event = generate_synthetic_wedding(seed=42)
    assert len(event.guests) == 400
    assert len(event.households) == 100
    assert event.venue is not None
    assert len(event.venue.tables) == 40

    baseline = solve_seating_plan(
        event, seed=42, time_budget_ms=5000, skip_annealing=True, version=1
    )
    optimized = solve_seating_plan(
        event, seed=42, time_budget_ms=5000, skip_annealing=False, version=1
    )
    optimized_repeat = solve_seating_plan(
        event, seed=42, time_budget_ms=5000, skip_annealing=False, version=1
    )

    assert baseline.status == SolverStatus.VALID
    assert baseline.validation_report.is_valid is True
    assert optimized.status == SolverStatus.VALID
    assert optimized.validation_report.is_valid is True
    assert optimized.soft_score.total_score >= baseline.soft_score.total_score

    # Verify deterministic reproducibility at 400-guest scale
    assert optimized.household_assignments == optimized_repeat.household_assignments
    assert optimized.guest_assignments == optimized_repeat.guest_assignments
    assert optimized.soft_score.model_dump() == optimized_repeat.soft_score.model_dump()

    # Late RSVP repair on the 400-guest plan
    event.guests.append(
        Guest(id="gst-late-1", full_name="Late VIP", household_id="hh-late-1", is_vip=True, cold_sensitive=True)
    )
    event.households.append(
        Household(id="hh-late-1", name="Late VIP HH", guest_ids=["gst-late-1"], is_vip=True)
    )
    proposal, repaired = repair_seating_plan(
        event, optimized, mode=SolverMode.RESPECT_LOCKS, seed=42
    )
    assert proposal.status == SolverStatus.VALID
    assert repaired is not None
    assert proposal.hard_violations_after == 0
    assert len(proposal.moved_households) <= 2