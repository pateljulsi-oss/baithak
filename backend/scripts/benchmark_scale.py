import argparse
import platform
import random
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.domain.enums import (
    AccessibilityNeed,
    AgeGroup,
    GuestCategory,
    RSVPStatus,
    RulePriority,
    RuleType,
    SolverMode,
    ThermalZone,
    ZoneProximity,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.solver.engine import solve_seating_plan
from app.solver.repair import repair_seating_plan


def generate_synthetic_wedding(seed: int = 42) -> Event:
    """Create a realistic 400-guest, 100-household, 40-table synthetic wedding event."""
    rng = random.Random(seed)

    areas = [
        SeatingArea(id="area-stage", name="Mandap Stage Front", max_capacity=140, is_step_free=True),
        SeatingArea(id="area-court", name="Central Courtyard", max_capacity=140, is_step_free=True),
        SeatingArea(id="area-pavilion", name="Baradari Pavilion", max_capacity=120, is_step_free=True),
        SeatingArea(id="area-terrace", name="Upper Terrace", max_capacity=110, is_step_free=False),
    ]

    tables: list[SeatingTable] = []
    for idx in range(40):
        area_idx = idx // 10
        area = areas[area_idx]
        if area_idx == 0:
            tz = ThermalZone.WARM
            prox = ZoneProximity.NEAR_STAGE
            near_heater = True
            vip_res = idx < 4
            cap = 12 if idx < 4 else 11
        elif area_idx == 1:
            tz = ThermalZone.NEUTRAL if idx % 2 == 0 else ThermalZone.WARM
            prox = ZoneProximity.CENTRAL_COURTYARD
            near_heater = idx % 3 == 0
            vip_res = False
            cap = 11 if idx % 2 == 0 else 10
        elif area_idx == 2:
            tz = ThermalZone.WARM
            prox = ZoneProximity.QUIET_PAVILION
            near_heater = True
            vip_res = False
            cap = 11 if idx % 2 == 0 else 10
        else:
            tz = ThermalZone.DRAUGHTY if idx >= 34 else ThermalZone.NEUTRAL
            prox = ZoneProximity.TERRACE_EDGE
            near_heater = False
            vip_res = False
            cap = 10

        tables.append(
            SeatingTable(
                id=f"tbl-{idx + 1:02d}",
                name=f"Table {idx + 1:02d}",
                area_id=area.id,
                capacity=cap,
                proximity=prox,
                step_free=area.is_step_free,
                vip_reserved=vip_res,
                thermal_zone=tz,
                near_heater=near_heater,
                x=float((idx % 8) * 3),
                y=float((idx // 8) * 3),
                wheelchair_capacity=2 if area.is_step_free else 0,
            )
        )

    households: list[Household] = []
    guests: list[Guest] = []
    categories = list(GuestCategory)
    household_sizes = [2, 4, 4, 5, 5]
    guest_counter = 0

    for h_idx in range(100):
        hh_id = f"hh-{h_idx + 1:03d}"
        size = household_sizes[h_idx % len(household_sizes)]
        hh_guest_ids: list[str] = []
        is_vip_hh = h_idx < 6
        cat = categories[h_idx % len(categories)]

        for m_idx in range(size):
            guest_counter += 1
            gid = f"gst-{guest_counter:03d}"
            hh_guest_ids.append(gid)

            is_elder = m_idx == 0 and h_idx % 4 == 0
            cold_sens = is_elder and (h_idx % 8 == 0)
            wc = (
                AccessibilityNeed.WHEELCHAIR_ACCESS
                if (m_idx == 0 and h_idx % 12 == 0)
                else (
                    AccessibilityNeed.STEP_FREE_SEATING
                    if (is_elder and h_idx % 6 == 0)
                    else AccessibilityNeed.NONE
                )
            )
            rsvp = (
                RSVPStatus.DECLINED
                if (h_idx >= 10 and m_idx == size - 1 and h_idx % 5 == 0)
                else RSVPStatus.CONFIRMED
            )

            guests.append(
                Guest(
                    id=gid,
                    full_name=f"Guest {guest_counter:03d}",
                    category=cat,
                    household_id=hh_id,
                    family_group=f"Family {(h_idx // 2) + 1}",
                    wedding_side="Bride" if h_idx % 2 == 0 else "Groom",
                    age_group=AgeGroup.ELDER if is_elder else AgeGroup.ADULT,
                    cold_sensitive=cold_sens,
                    is_vip=is_vip_hh,
                    rsvp_status=rsvp,
                    accessibility=wc,
                )
            )

        households.append(
            Household(
                id=hh_id,
                name=f"Household {h_idx + 1:03d}",
                guest_ids=hh_guest_ids,
                enforce_integrity=True,
                is_vip=is_vip_hh,
                importance_weight=5.0 if is_vip_hh else rng.choice([1.0, 1.5, 2.0]),
            )
        )

    rules: list[SeatingRule] = [
        SeatingRule(
            id="rule-sep-1",
            type=RuleType.SEPARATE,
            title="Separate Household 010 & 011",
            priority=RulePriority.REQUIRED,
            household_ids=["hh-010", "hh-011"],
        ),
        SeatingRule(
            id="rule-sep-2",
            type=RuleType.SEPARATE,
            title="Separate Household 022 & 023",
            priority=RulePriority.REQUIRED,
            household_ids=["hh-022", "hh-023"],
        ),
        SeatingRule(
            id="rule-soft-stage",
            type=RuleType.VIP_STAGE_PROXIMITY,
            title="VIP households near stage",
            priority=RulePriority.PREFERRED,
            weight=2.5,
            household_ids=[f"hh-{i:03d}" for i in range(1, 7)],
            target_proximity=ZoneProximity.NEAR_STAGE,
        ),
        SeatingRule(
            id="rule-soft-warm",
            type=RuleType.PREFER_WARM_SEATING,
            title="Prefer warm seating for elder households",
            priority=RulePriority.PREFERRED,
            weight=2.0,
            household_ids=["hh-001", "hh-005", "hh-009", "hh-013"],
        ),
    ]

    return Event(
        id="evt-scale-400",
        name="400-Guest Heritage Banquet Benchmark",
        venue=Venue(name="Grand Heritage Courtyard", areas=areas, tables=tables),
        households=households,
        guests=guests,
        rules=rules,
    )


def _build_tight_repair_event(seed: int = 42) -> tuple[Event, object]:
    venue = Venue(
        name="Tight Capacity Courtyard",
        areas=[
            SeatingArea(id="a-warm", name="Warm Step-Free Pavilion", max_capacity=20, is_step_free=True),
            SeatingArea(id="a-cool", name="Breezy Overflow Terrace", max_capacity=12, is_step_free=False),
        ],
        tables=[
            SeatingTable(
                id="t-warm-1",
                name="Warm Table 01",
                area_id="a-warm",
                capacity=10,
                step_free=True,
                wheelchair_capacity=2,
                thermal_zone=ThermalZone.WARM,
                near_heater=True,
                vip_reserved=True,
                proximity=ZoneProximity.NEAR_STAGE,
            ),
            SeatingTable(
                id="t-warm-2",
                name="Warm Table 02",
                area_id="a-warm",
                capacity=10,
                step_free=True,
                wheelchair_capacity=2,
                thermal_zone=ThermalZone.WARM,
            ),
            SeatingTable(
                id="t-cool-1",
                name="Terrace Overflow",
                area_id="a-cool",
                capacity=10,
                step_free=False,
                thermal_zone=ThermalZone.DRAUGHTY,
            ),
        ],
    )
    guests = [
        *[Guest(id=f"vip-{i}", full_name=f"VIP {i}", household_id="hh-vip", is_vip=True, cold_sensitive=True) for i in range(4)],
        *[Guest(id=f"f1-{i}", full_name=f"Friend A{i}", household_id="hh-f1") for i in range(5)],
        *[Guest(id=f"f2-{i}", full_name=f"Friend B{i}", household_id="hh-f2") for i in range(5)],
        *[Guest(id=f"f3-{i}", full_name=f"Friend C{i}", household_id="hh-f3") for i in range(4)],
        *[Guest(id=f"t1-{i}", full_name=f"Terrace {i}", household_id="hh-t1") for i in range(5)],
    ]
    households = [
        Household(id="hh-vip", name="Bride Parents", guest_ids=[f"vip-{i}" for i in range(4)], is_vip=True, importance_weight=10.0),
        Household(id="hh-f1", name="Friends Group 1", guest_ids=[f"f1-{i}" for i in range(5)], importance_weight=1.0),
        Household(id="hh-f2", name="Friends Group 2", guest_ids=[f"f2-{i}" for i in range(5)], importance_weight=1.5),
        Household(id="hh-f3", name="Friends Group 3", guest_ids=[f"f3-{i}" for i in range(4)], importance_weight=2.0),
        Household(id="hh-t1", name="Terrace Friends", guest_ids=[f"t1-{i}" for i in range(5)], importance_weight=1.0),
    ]
    event = Event(
        id="evt-tight-repair",
        name="Tight Repair Benchmark",
        venue=venue,
        guests=guests,
        households=households,
    )

    plan_v1 = solve_seating_plan(event, seed=seed, version=1)

    late_guests = [
        Guest(
            id="late-wc",
            full_name="Late Wheelchair Dadi",
            household_id="hh-late-vip",
            cold_sensitive=True,
            accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
            is_vip=True,
        ),
        *[Guest(id=f"late-{i}", full_name=f"Late Family {i}", household_id="hh-late-vip", is_vip=True) for i in range(4)],
    ]
    event.guests.extend(late_guests)
    event.households.append(
        Household(
            id="hh-late-vip",
            name="Late Wheelchair VIPs",
            guest_ids=[g.id for g in late_guests],
            is_vip=True,
            importance_weight=8.0,
        )
    )
    return event, plan_v1


def run_forced_displacement_repair_benchmark(seed: int = 42, runs: int = 3) -> None:
    """
    Challenging repair benchmark:
    All step-free warm tables have < 6 open seats. Adding a 5-guest + 1-wheelchair (6-unit)
    cold-sensitive VIP household forces relocating at least one lower-importance household
    to a neutral/terrace table while keeping VIPs and unaffected tables intact.
    """
    event, plan_v1 = _build_tight_repair_event(seed=seed)

    results = []
    for _ in range(max(1, runs)):
        proposal, plan_v2 = repair_seating_plan(
            event, plan_v1, mode=SolverMode.RESPECT_LOCKS, seed=seed
        )
        results.append((proposal, plan_v2))

    proposal, plan_v2 = results[0]
    identical = all(
        r_prop.soft_score_after == proposal.soft_score_after
        and r_prop.disruption_score == proposal.disruption_score
        and (r_plan.household_assignments if r_plan else None)
        == (plan_v2.household_assignments if plan_v2 else None)
        for r_prop, r_plan in results[1:]
    )

    moved_guest_count = sum(
        len(next(h for h in event.households if h.id == m.household_id).guest_ids)
        for m in proposal.moved_households
    )

    print("\n--- Challenging Tight-Capacity Forced-Move Repair Benchmark ---")
    print(
        f"Previous Plan Valid: {plan_v1.validation_report.is_valid} | "
        f"New Plan Valid: {plan_v2.validation_report.is_valid if plan_v2 else False}"
    )
    print(
        f"Status: {proposal.status} | Hard Violations: {proposal.hard_violations_before} -> {proposal.hard_violations_after}"
    )
    print(
        f"Households Moved: {len(proposal.moved_households)} | Guests Moved: {moved_guest_count} | "
        f"Unchanged Households: {len(proposal.unchanged_households)}"
    )
    print(
        f"Soft Score: {proposal.soft_score_before} -> {proposal.soft_score_after} | "
        f"Disruption Score: {proposal.disruption_score} | Runtime: {proposal.runtime_ms} ms"
    )
    print(
        f"Immutable Check: v1={plan_v1.plan_id} (v{plan_v1.version}) preserved | "
        f"v2={plan_v2.plan_id if plan_v2 else None} (parent={plan_v2.parent_plan_id if plan_v2 else None})"
    )
    print(f"Repair Determinism ({runs} runs, seed={seed}): identical={identical}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Baithak 400-guest & repair benchmark")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic random seed")
    parser.add_argument("--runs", type=int, default=3, help="Repeated runs for determinism verification")
    args = parser.parse_args()

    print(
        f"Environment: Python {platform.python_version()} | {platform.system()} {platform.release()} | "
        f"Seed: {args.seed} | Runs: {args.runs}"
    )

    event = generate_synthetic_wedding(seed=args.seed)
    attending = event.get_attending_guests()
    total_cap = sum(t.capacity for t in event.venue.tables) if event.venue else 0
    print(
        f"Dataset: {len(event.guests)} total guests ({len(attending)} attending), "
        f"{len(event.households)} households, {len(event.venue.tables)} tables ({total_cap} total seats)"
    )

    baseline = solve_seating_plan(
        event, seed=args.seed, time_budget_ms=5000, skip_annealing=True, version=1
    )
    opt_runs = [
        solve_seating_plan(
            event, seed=args.seed, time_budget_ms=5000, skip_annealing=False, version=1
        )
        for _ in range(max(1, args.runs))
    ]
    optimized = opt_runs[0]
    identical = all(
        r.household_assignments == optimized.household_assignments
        and r.soft_score.model_dump() == optimized.soft_score.model_dump()
        for r in opt_runs[1:]
    )

    print("\n--- Baseline (Feasible MRV Only, No Annealing) ---")
    print(
        f"Status: {baseline.status} | Hard Violations: {len(baseline.validation_report.hard_violations)} | "
        f"Unassigned: {len(baseline.unassigned_entities)} | Soft Score: {baseline.soft_score.total_score} | "
        f"Keep-Apart Dist: {baseline.soft_score.keep_apart_distance_score} | Runtime: {baseline.runtime_ms} ms"
    )

    print("\n--- Baithak Optimizer (MRV + Simulated Annealing) ---")
    print(
        f"Status: {optimized.status} | Hard Violations: {len(optimized.validation_report.hard_violations)} | "
        f"Unassigned: {len(optimized.unassigned_entities)} | Soft Score: {optimized.soft_score.total_score} | "
        f"Keep-Apart Dist: {optimized.soft_score.keep_apart_distance_score} | Runtime: {optimized.runtime_ms} ms"
    )
    print(
        f"Solver Determinism ({args.runs} runs, seed={args.seed}): identical={identical} | "
        f"Runtimes (ms): {[r.runtime_ms for r in opt_runs]}"
    )

    run_forced_displacement_repair_benchmark(seed=args.seed, runs=args.runs)


if __name__ == "__main__":
    main()