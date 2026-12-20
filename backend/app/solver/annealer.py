import math
import random
import time

from app.domain.enums import (
    RuleType,
    SeatingPreference,
    ThermalZone,
    ZoneProximity,
)
from app.domain.plan import SoftScoreBreakdown
from app.solver.constraints import ProblemContext
from app.solver.feasible import PlacementUnit


def evaluate_soft_score(
    ctx: ProblemContext,
    units: list[PlacementUnit],
    unit_assignments: dict[str, str],
    reference_household_assignments: dict[str, str | None] | None = None,
) -> SoftScoreBreakdown:
    """Compute a transparent soft-objective score breakdown for a feasible assignment."""
    warmth = 0.0
    heater = 0.0
    vip_stage = 0.0
    social = 0.0
    area_score = 0.0
    keep_apart_dist = 0.0
    balance = 0.0
    disruption_pen = 0.0

    table_units_used: dict[str, int] = {tid: 0 for tid in ctx.tables_by_id}
    table_guests: dict[str, list[str]] = {tid: [] for tid in ctx.tables_by_id}
    guest_table: dict[str, str] = {}
    hh_table: dict[str, str] = {}

    for unit in units:
        tid = unit_assignments[unit.unit_id]
        table_units_used[tid] += unit.total_seat_units
        table_guests[tid].extend(unit.guest_ids)
        for hid in unit.household_ids:
            hh_table.setdefault(hid, tid)
        for gid in unit.guest_ids:
            guest_table[gid] = tid

    elder_rule = next(
        (r for r in ctx.soft_rules if r.type == RuleType.ELDERLY_PRIORITY),
        None,
    )
    elder_mult = elder_rule.weight if elder_rule else 1.0

    # 1. Guest comfort, warmth, heater proximity, VIP stage & seating preferences
    for gid in sorted(guest_table.keys()):
        tid = guest_table[gid]
        guest = ctx.attending_guests_by_id[gid]
        table = ctx.tables_by_id[tid]

        if guest.cold_sensitive:
            if table.thermal_zone == ThermalZone.WARM:
                warmth += 20.0
            elif table.thermal_zone == ThermalZone.NEUTRAL:
                warmth += 5.0
            if table.near_heater:
                heater += 12.0

        if guest.is_elderly:
            if table.thermal_zone == ThermalZone.WARM:
                warmth += 10.0 * elder_mult
            elif table.thermal_zone == ThermalZone.DRAUGHTY:
                warmth -= 12.0 * elder_mult
            if table.near_heater:
                heater += 6.0 * elder_mult
            if table.proximity in (ZoneProximity.NEAR_STAGE, ZoneProximity.QUIET_PAVILION):
                social += 6.0 * elder_mult
            elif table.proximity == ZoneProximity.TERRACE_EDGE:
                social -= 6.0 * elder_mult

        if guest.is_vip and (
            table.vip_reserved or table.proximity == ZoneProximity.NEAR_STAGE
        ):
            vip_stage += 15.0

        if (
            guest.seating_preference == SeatingPreference.NEAR_MANDAP_STAGE
            and table.proximity == ZoneProximity.NEAR_STAGE
        ):
            social += 8.0
        elif (
            guest.seating_preference == SeatingPreference.QUIET_COURTYARD_ZONE
            and table.proximity == ZoneProximity.QUIET_PAVILION
        ):
            social += 8.0

    # 2. Explicit soft rules
    for rule in ctx.soft_rules:
        w = rule.weight
        target_guests = [gid for gid in rule.guest_ids if gid in guest_table]
        for hh_id in rule.household_ids:
            spec = ctx.household_specs.get(hh_id)
            if spec:
                target_guests.extend(
                    g.id for g in spec.attending_guests if g.id in guest_table
                )

        if rule.type == RuleType.PREFER_WARM_SEATING:
            for gid in target_guests:
                tz = ctx.tables_by_id[guest_table[gid]].thermal_zone
                warmth += (
                    (15.0 * w)
                    if tz == ThermalZone.WARM
                    else (-5.0 * w if tz == ThermalZone.DRAUGHTY else 0.0)
                )

        elif rule.type == RuleType.PREFER_HEATER_PROXIMITY:
            for gid in target_guests:
                if ctx.tables_by_id[guest_table[gid]].near_heater:
                    heater += 15.0 * w

        elif rule.type in (RuleType.PREFER_STAGE_ZONE, RuleType.VIP_STAGE_PROXIMITY):
            desired = rule.target_proximity or ZoneProximity.NEAR_STAGE
            for gid in target_guests:
                if ctx.tables_by_id[guest_table[gid]].proximity == desired:
                    vip_stage += 15.0 * w

        elif rule.type == RuleType.PREFER_AREA and rule.target_area_id:
            for gid in target_guests:
                if ctx.tables_by_id[guest_table[gid]].area_id == rule.target_area_id:
                    area_score += 15.0 * w

        elif rule.type in (
            RuleType.KEEP_TOGETHER,
            RuleType.COMPANION_REQUIRED,
            RuleType.KEEP_FAMILY_TOGETHER,
            RuleType.KEEP_HOUSEHOLD_TOGETHER,
        ):
            if len(target_guests) >= 2:
                distinct_tables = {guest_table[gid] for gid in target_guests}
                if len(distinct_tables) == 1:
                    social += 25.0 * w
            elif (
                rule.type in (RuleType.KEEP_FAMILY_TOGETHER, RuleType.KEEP_HOUSEHOLD_TOGETHER)
                and not rule.guest_ids
                and not rule.household_ids
            ):
                for spec in ctx.household_specs.values():
                    if len(spec.attending_guests) >= 2:
                        hh_tables = {
                            guest_table[g.id]
                            for g in spec.attending_guests
                            if g.id in guest_table
                        }
                        if len(hh_tables) == 1:
                            social += 20.0 * w

        elif rule.type == RuleType.SEPARATE and len(target_guests) >= 2:
            for i, g1 in enumerate(target_guests):
                for g2 in target_guests[i + 1 :]:
                    t1 = ctx.tables_by_id[guest_table[g1]]
                    t2 = ctx.tables_by_id[guest_table[g2]]
                    if t1.id == t2.id:
                        social -= 30.0 * w
                    else:
                        keep_apart_dist += math.hypot(t1.x - t2.x, t1.y - t2.y) * 2.0 * w

        elif rule.type == RuleType.BALANCED_COMPOSITION:
            for tid, gids in table_guests.items():
                if not gids:
                    continue
                cats = {ctx.attending_guests_by_id[gid].category for gid in gids}
                if len(cats) > 1:
                    balance += (len(cats) - 1) * 2.5 * w

    # 3. Hard keep-apart pairs earn distance bonus when placed farther apart (sorted for FP stability)
    for g1, g2 in sorted(ctx.hard_separate_pairs):
        if g1 in guest_table and g2 in guest_table:
            t1 = ctx.tables_by_id[guest_table[g1]]
            t2 = ctx.tables_by_id[guest_table[g2]]
            keep_apart_dist += math.hypot(t1.x - t2.x, t1.y - t2.y) * 1.5

    # 4. Social affinity + table balance
    for tid, gids in table_guests.items():
        if not gids:
            continue
        table = ctx.tables_by_id[tid]
        fill_ratio = table_units_used[tid] / max(1, table.capacity)
        if len(gids) == 1 and table.capacity >= 4:
            balance -= 4.0
        else:
            balance += 4.0 * (1.0 - abs(0.75 - fill_ratio))

        side_counts: dict[str, int] = {}
        for gid in gids:
            g = ctx.attending_guests_by_id[gid]
            key = g.wedding_side or g.category.value
            side_counts[key] = side_counts.get(key, 0) + 1
        for cnt in side_counts.values():
            if cnt > 1:
                social += (cnt - 1) * 2.0

    # 5. Disruption penalty (during repair mode)
    if reference_household_assignments is not None:
        for hid in sorted(hh_table.keys()):
            new_tid = hh_table[hid]
            old_tid = reference_household_assignments.get(hid)
            if old_tid is not None and old_tid != new_tid:
                spec = ctx.household_specs[hid]
                disruption_pen += 100.0 + (25.0 * spec.household.importance_weight)

    total = round(
        warmth
        + heater
        + vip_stage
        + social
        + area_score
        + keep_apart_dist
        + balance
        - disruption_pen,
        3,
    )
    return SoftScoreBreakdown(
        total_score=total,
        warmth_score=round(warmth, 3),
        heater_proximity_score=round(heater, 3),
        vip_stage_score=round(vip_stage, 3),
        social_preference_score=round(social, 3),
        preferred_area_score=round(area_score, 3),
        keep_apart_distance_score=round(keep_apart_dist, 3),
        balance_score=round(balance, 3),
        disruption_penalty=round(disruption_pen, 3),
    )


def optimize_with_simulated_annealing(
    ctx: ProblemContext,
    units: list[PlacementUnit],
    unit_domains: dict[str, list[str]],
    initial_guest_assignments: dict[str, str | None],
    seed: int = 42,
    time_budget_ms: int = 1500,
    max_iterations: int = 1500,
    reference_household_assignments: dict[str, str | None] | None = None,
) -> tuple[dict[str, str | None], dict[str, str | None], SoftScoreBreakdown]:
    """Stage C: Improve soft objectives while preserving every hard constraint."""
    if not units or len(ctx.tables_by_id) <= 1:
        unit_map = {
            u.unit_id: initial_guest_assignments[u.guest_ids[0]]  # type: ignore[misc]
            for u in units
            if initial_guest_assignments.get(u.guest_ids[0]) is not None
        }
        score = evaluate_soft_score(ctx, units, unit_map, reference_household_assignments)
        hh_map: dict[str, str | None] = {}
        guest_map: dict[str, str | None] = {}
        for u in units:
            tid = unit_map.get(u.unit_id)
            for hid in u.household_ids:
                hh_map.setdefault(hid, tid)
            for gid in u.guest_ids:
                guest_map[gid] = tid
        return hh_map, guest_map, score

    rng = random.Random(seed)
    deadline = time.perf_counter() + (max(10, time_budget_ms) / 1000.0)

    current_assign: dict[str, str] = {
        u.unit_id: initial_guest_assignments[u.guest_ids[0]]  # type: ignore[misc]
        for u in units
    }
    rem_cap: dict[str, int] = {tid: t.capacity for tid, t in ctx.tables_by_id.items()}
    rem_wc: dict[str, int] = {
        tid: (t.wheelchair_capacity or 0) for tid, t in ctx.tables_by_id.items()
    }
    table_guests: dict[str, set[str]] = {tid: set() for tid in ctx.tables_by_id}

    for u in units:
        tid = current_assign[u.unit_id]
        rem_cap[tid] -= u.total_seat_units
        rem_wc[tid] -= u.wheelchair_slots_needed
        table_guests[tid].update(u.guest_ids)

    movable_units = [
        u for u in units if u.pinned_table_id is None and len(unit_domains[u.unit_id]) > 1
    ]
    if not movable_units:
        score = evaluate_soft_score(
            ctx, units, current_assign, reference_household_assignments
        )
        hh_map = {}
        guest_map = {}
        for u in units:
            tid = current_assign[u.unit_id]
            for hid in u.household_ids:
                hh_map.setdefault(hid, tid)
            for gid in u.guest_ids:
                guest_map[gid] = tid
        return hh_map, guest_map, score

    current_breakdown = evaluate_soft_score(
        ctx, units, current_assign, reference_household_assignments
    )
    best_assign = dict(current_assign)
    best_breakdown = current_breakdown

    def can_fit(unit: PlacementUnit, tid: str, ignore_guest_ids: set[str] | None = None) -> bool:
        if tid not in unit_domains[unit.unit_id]:
            return False
        if rem_cap[tid] < unit.total_seat_units:
            return False
        if rem_wc[tid] < unit.wheelchair_slots_needed:
            return False
        ignore = ignore_guest_ids or set()
        for gid in unit.guest_ids:
            for sgid in table_guests[tid]:
                if sgid not in ignore and ctx.are_guests_separated(gid, sgid):
                    return False
        return True

    temperature = 25.0
    cooling = 0.994

    for step in range(max_iterations):
        if temperature < 0.05:
            break
        if step % 64 == 0 and time.perf_counter() >= deadline:
            break

        if len(movable_units) >= 2 and rng.random() < 0.35:
            u1, u2 = rng.sample(movable_units, 2)
            t1, t2 = current_assign[u1.unit_id], current_assign[u2.unit_id]
            if t1 == t2:
                temperature *= cooling
                continue

            rem_cap[t1] += u1.total_seat_units
            rem_wc[t1] += u1.wheelchair_slots_needed
            rem_cap[t2] += u2.total_seat_units
            rem_wc[t2] += u2.wheelchair_slots_needed

            u1_gset = set(u1.guest_ids)
            u2_gset = set(u2.guest_ids)

            if can_fit(u1, t2, ignore_guest_ids=u2_gset) and can_fit(
                u2, t1, ignore_guest_ids=u1_gset
            ):
                current_assign[u1.unit_id] = t2
                current_assign[u2.unit_id] = t1
                rem_cap[t2] -= u1.total_seat_units
                rem_wc[t2] -= u1.wheelchair_slots_needed
                rem_cap[t1] -= u2.total_seat_units
                rem_wc[t1] -= u2.wheelchair_slots_needed
                table_guests[t1] = (table_guests[t1] - u1_gset) | u2_gset
                table_guests[t2] = (table_guests[t2] - u2_gset) | u1_gset

                cand_breakdown = evaluate_soft_score(
                    ctx, units, current_assign, reference_household_assignments
                )
                delta = cand_breakdown.total_score - current_breakdown.total_score
                if delta >= 0 or rng.random() < math.exp(delta / temperature):
                    current_breakdown = cand_breakdown
                    if cand_breakdown.total_score > best_breakdown.total_score:
                        best_breakdown = cand_breakdown
                        best_assign = dict(current_assign)
                else:
                    current_assign[u1.unit_id] = t1
                    current_assign[u2.unit_id] = t2
                    rem_cap[t2] += u1.total_seat_units - u2.total_seat_units
                    rem_wc[t2] += u1.wheelchair_slots_needed - u2.wheelchair_slots_needed
                    rem_cap[t1] += u2.total_seat_units - u1.total_seat_units
                    rem_wc[t1] += u2.wheelchair_slots_needed - u1.wheelchair_slots_needed
                    table_guests[t1] = (table_guests[t1] - u2_gset) | u1_gset
                    table_guests[t2] = (table_guests[t2] - u1_gset) | u2_gset
            else:
                rem_cap[t1] -= u1.total_seat_units
                rem_wc[t1] -= u1.wheelchair_slots_needed
                rem_cap[t2] -= u2.total_seat_units
                rem_wc[t2] -= u2.wheelchair_slots_needed
        else:
            u = rng.choice(movable_units)
            old_t = current_assign[u.unit_id]
            new_t = rng.choice(unit_domains[u.unit_id])
            if new_t == old_t or not can_fit(u, new_t):
                temperature *= cooling
                continue

            u_gset = set(u.guest_ids)
            current_assign[u.unit_id] = new_t
            rem_cap[old_t] += u.total_seat_units
            rem_wc[old_t] += u.wheelchair_slots_needed
            rem_cap[new_t] -= u.total_seat_units
            rem_wc[new_t] -= u.wheelchair_slots_needed
            table_guests[old_t] -= u_gset
            table_guests[new_t] |= u_gset

            cand_breakdown = evaluate_soft_score(
                ctx, units, current_assign, reference_household_assignments
            )
            delta = cand_breakdown.total_score - current_breakdown.total_score
            if delta >= 0 or rng.random() < math.exp(delta / temperature):
                current_breakdown = cand_breakdown
                if cand_breakdown.total_score > best_breakdown.total_score:
                    best_breakdown = cand_breakdown
                    best_assign = dict(current_assign)
            else:
                current_assign[u.unit_id] = old_t
                rem_cap[new_t] += u.total_seat_units
                rem_wc[new_t] += u.wheelchair_slots_needed
                rem_cap[old_t] -= u.total_seat_units
                rem_wc[old_t] -= u.wheelchair_slots_needed
                table_guests[new_t] -= u_gset
                table_guests[old_t] |= u_gset

        temperature *= cooling

    best_hh: dict[str, str | None] = {}
    best_guest: dict[str, str | None] = {}
    for u in units:
        tid = best_assign[u.unit_id]
        for hid in u.household_ids:
            best_hh.setdefault(hid, tid)
        for gid in u.guest_ids:
            best_guest[gid] = tid

    return best_hh, best_guest, best_breakdown