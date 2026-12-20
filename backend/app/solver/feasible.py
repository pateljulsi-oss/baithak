import random
import time
from dataclasses import dataclass

from app.domain.enums import SolverMode, SolverStatus, ThermalZone
from app.domain.event import Event
from app.domain.venue import SeatingTable
from app.solver.constraints import ProblemContext


@dataclass
class PlacementUnit:
    """An indivisible group of households/guests that must share one table."""

    unit_id: str
    household_ids: list[str]
    guest_ids: list[str]
    total_seat_units: int
    wheelchair_slots_needed: int
    requires_step_free: bool
    has_cold_sensitive: bool
    pinned_table_id: str | None
    is_vip: bool


@dataclass
class FeasibleSearchResult:
    status: SolverStatus
    household_assignments: dict[str, str | None]
    guest_assignments: dict[str, str | None]
    units: list[PlacementUnit]
    unit_domains: dict[str, list[str]]
    diagnostics: list[str]


def build_placement_units(
    ctx: ProblemContext,
    locked_household_assignments: dict[str, str] | None = None,
) -> tuple[list[PlacementUnit], list[str]]:
    """Group indivisible households and hard keep-together / family rules via deterministic Union-Find."""
    attending_gids = sorted(ctx.attending_guests_by_id.keys())
    if not attending_gids:
        return [], []

    parent: dict[str, str] = {gid: gid for gid in attending_gids}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            # Deterministic root selection independent of merge order
            low, high = (ra, rb) if ra < rb else (rb, ra)
            parent[high] = low

    # 1. Keep members of the same household together whenever integrity is required
    for hh_id in sorted(ctx.household_specs.keys()):
        spec = ctx.household_specs[hh_id]
        if spec.effective_enforce_integrity and len(spec.attending_guests) >= 2:
            first_gid = spec.attending_guests[0].id
            for g in spec.attending_guests[1:]:
                union(first_gid, g.id)

    # 2. Merge hard keep-together, keep-family-together, and companion groups
    for grp in ctx.hard_together_groups:
        valid_gids = sorted(gid for gid in grp if gid in parent)
        for other in valid_gids[1:]:
            union(valid_gids[0], other)

    clusters: dict[str, list[str]] = {}
    for gid in attending_gids:
        root = find(gid)
        clusters.setdefault(root, []).append(gid)

    units: list[PlacementUnit] = []
    conflicts: list[str] = []
    locked_map = locked_household_assignments or {}

    for root_gid in sorted(clusters.keys()):
        member_gids = sorted(clusters[root_gid])
        member_hhs: list[str] = []
        seen_hhs: set[str] = set()
        pinned_tables: set[str] = set()
        total_units = 0
        wc_slots = 0
        step_free = False
        cold_sens = False
        is_vip = False

        for gid in member_gids:
            guest = ctx.attending_guests_by_id[gid]
            total_units += guest.seat_units or 1
            if guest.requires_wheelchair_slot():
                wc_slots += 1
            step_free = step_free or guest.requires_step_free()
            cold_sens = (
                cold_sens
                or guest.cold_sensitive
                or gid in ctx.hard_cold_sensitive_guests
            )
            is_vip = is_vip or guest.is_vip

            if (
                ctx.mode == SolverMode.RESPECT_LOCKS
                and guest.locked_seat
                and guest.assigned_table_id
            ):
                pinned_tables.add(guest.assigned_table_id)

            hid = ctx.guest_to_household.get(gid)
            if hid and hid not in seen_hhs:
                seen_hhs.add(hid)
                member_hhs.append(hid)
                spec = ctx.household_specs.get(hid)
                if spec:
                    is_vip = is_vip or spec.is_vip
                    if spec.pinned_table_id:
                        pinned_tables.add(spec.pinned_table_id)
                    elif hid in locked_map:
                        pinned_tables.add(locked_map[hid])

        member_hhs.sort()
        if len(pinned_tables) > 1:
            conflicts.append(
                f"Linked keep-together / family group ({', '.join(member_hhs)}) "
                f"has conflicting pinned tables: {', '.join(sorted(pinned_tables))}."
            )
            continue

        pinned_tid = next(iter(sorted(pinned_tables))) if pinned_tables else None
        units.append(
            PlacementUnit(
                unit_id=f"unit-{root_gid}",
                household_ids=member_hhs,
                guest_ids=member_gids,
                total_seat_units=total_units,
                wheelchair_slots_needed=wc_slots,
                requires_step_free=step_free,
                has_cold_sensitive=cold_sens,
                pinned_table_id=pinned_tid,
                is_vip=is_vip,
            )
        )

    units.sort(key=lambda u: u.unit_id)
    return units, conflicts


def compute_static_unit_domains(
    ctx: ProblemContext, units: list[PlacementUnit]
) -> tuple[dict[str, list[str]], list[str]]:
    """Compute deterministically sorted compatible tables for each PlacementUnit before search."""
    domains: dict[str, list[str]] = {}
    diagnostics: list[str] = []
    sorted_tables = sorted(ctx.tables_by_id.values(), key=lambda t: t.id)

    for unit in units:
        for i, g1 in enumerate(unit.guest_ids):
            for g2 in unit.guest_ids[i + 1 :]:
                if ctx.are_guests_separated(g1, g2):
                    diagnostics.append(
                        f"Linked keep-together / family group ({', '.join(unit.household_ids)}) "
                        f"contains a hard keep-apart pair."
                    )

        compat: list[str] = []
        for table in sorted_tables:
            if unit.pinned_table_id is not None and table.id != unit.pinned_table_id:
                continue
            if unit.total_seat_units > table.capacity:
                continue
            if unit.wheelchair_slots_needed > (table.wheelchair_capacity or 0):
                continue
            if unit.requires_step_free and not table.step_free:
                continue
            if unit.has_cold_sensitive and table.thermal_zone == ThermalZone.DRAUGHTY:
                continue
            if not all(
                ctx.table_matches_guest_hard_filters(gid, table)
                for gid in unit.guest_ids
            ):
                continue
            compat.append(table.id)

        domains[unit.unit_id] = compat
        if not compat:
            diagnostics.append(
                f"Placement group ({', '.join(unit.household_ids)}) needing {unit.total_seat_units} "
                f"seat units has no compatible table."
            )

    return domains, diagnostics


def _table_heuristic_priority(
    unit: PlacementUnit, table: SeatingTable, remaining_units: int, rng: random.Random
) -> tuple[float, float, str]:
    """Order candidate tables deterministically to find high-comfort feasible plans quickly."""
    score = 0.0
    if unit.has_cold_sensitive and table.thermal_zone == ThermalZone.WARM:
        score += 30.0
    if unit.is_vip and (table.vip_reserved or table.proximity == "Near Stage"):
        score += 20.0
    if table.near_heater and unit.has_cold_sensitive:
        score += 10.0
    leftover = remaining_units - unit.total_seat_units
    score -= leftover * 0.5
    return (score, rng.random(), table.id)


def find_feasible_plan(
    event: Event,
    mode: SolverMode = SolverMode.RESPECT_LOCKS,
    seed: int = 42,
    time_budget_ms: int = 3000,
    locked_household_assignments: dict[str, str] | None = None,
) -> FeasibleSearchResult:
    """Stage B: Deterministic MRV + Forward Checking + Backtracking solver with strict timeout tracking."""
    ctx = ProblemContext.build(event, mode=mode)
    units, merge_conflicts = build_placement_units(ctx, locked_household_assignments)
    if merge_conflicts:
        return FeasibleSearchResult(
            status=SolverStatus.INFEASIBLE,
            household_assignments={},
            guest_assignments={},
            units=units,
            unit_domains={},
            diagnostics=merge_conflicts,
        )

    if not units:
        return FeasibleSearchResult(
            status=SolverStatus.VALID,
            household_assignments={},
            guest_assignments={},
            units=[],
            unit_domains={},
            diagnostics=[],
        )

    domains, domain_diags = compute_static_unit_domains(ctx, units)
    if domain_diags:
        return FeasibleSearchResult(
            status=SolverStatus.INFEASIBLE,
            household_assignments={},
            guest_assignments={},
            units=units,
            unit_domains=domains,
            diagnostics=domain_diags,
        )

    rng = random.Random(seed)
    start_time = time.perf_counter()
    deadline = start_time + (max(1, time_budget_ms) / 1000.0)
    timed_out = False

    rem_cap: dict[str, int] = {
        tid: t.capacity for tid, t in ctx.tables_by_id.items()
    }
    rem_wc: dict[str, int] = {
        tid: (t.wheelchair_capacity or 0) for tid, t in ctx.tables_by_id.items()
    }
    table_guests: dict[str, list[str]] = {tid: [] for tid in ctx.tables_by_id}
    assigned_unit_table: dict[str, str] = {}

    def can_place(unit: PlacementUnit, tid: str) -> bool:
        if rem_cap[tid] < unit.total_seat_units:
            return False
        if rem_wc[tid] < unit.wheelchair_slots_needed:
            return False
        seated = table_guests[tid]
        for gid in unit.guest_ids:
            for sgid in seated:
                if ctx.are_guests_separated(gid, sgid):
                    return False
        return True

    def valid_tables_now(unit: PlacementUnit) -> list[str]:
        return [tid for tid in domains[unit.unit_id] if can_place(unit, tid)]

    unassigned: set[str] = {u.unit_id for u in units}
    units_by_id: dict[str, PlacementUnit] = {u.unit_id: u for u in units}

    def backtrack() -> bool:
        nonlocal timed_out
        if time.perf_counter() >= deadline:
            timed_out = True
            return False

        if not unassigned:
            return True

        best_unit: PlacementUnit | None = None
        best_candidates: list[str] = []
        min_domain_len = 10**9

        # Deterministic sorted iteration eliminates PYTHONHASHSEED dependence
        for uid in sorted(unassigned):
            u = units_by_id[uid]
            cands = valid_tables_now(u)
            clen = len(cands)
            if clen == 0:
                return False
            if (
                clen < min_domain_len
                or (
                    clen == min_domain_len
                    and best_unit is not None
                    and (u.total_seat_units, len(u.guest_ids), u.unit_id)
                    > (best_unit.total_seat_units, len(best_unit.guest_ids), best_unit.unit_id)
                )
            ):
                min_domain_len = clen
                best_unit = u
                best_candidates = cands
                if clen == 1:
                    break

        assert best_unit is not None
        ordered_candidates = sorted(
            best_candidates,
            key=lambda tid: _table_heuristic_priority(
                best_unit, ctx.tables_by_id[tid], rem_cap[tid], rng
            ),
            reverse=True,
        )

        unassigned.remove(best_unit.unit_id)
        for tid in ordered_candidates:
            assigned_unit_table[best_unit.unit_id] = tid
            rem_cap[tid] -= best_unit.total_seat_units
            rem_wc[tid] -= best_unit.wheelchair_slots_needed
            table_guests[tid].extend(best_unit.guest_ids)

            forward_ok = True
            for other_uid in sorted(unassigned):
                other = units_by_id[other_uid]
                if not any(can_place(other, otid) for otid in domains[other_uid]):
                    forward_ok = False
                    break

            if forward_ok and backtrack():
                return True

            del assigned_unit_table[best_unit.unit_id]
            rem_cap[tid] += best_unit.total_seat_units
            rem_wc[tid] += best_unit.wheelchair_slots_needed
            del table_guests[tid][-len(best_unit.guest_ids) :]

            if timed_out:
                break

        unassigned.add(best_unit.unit_id)
        return False

    found = backtrack()

    if not found:
        if timed_out:
            return FeasibleSearchResult(
                status=SolverStatus.TIMEOUT,
                household_assignments={},
                guest_assignments={},
                units=units,
                unit_domains=domains,
                diagnostics=[
                    f"Solver exceeded its {time_budget_ms}ms search budget before proving feasibility or infeasibility."
                ],
            )
        return FeasibleSearchResult(
            status=SolverStatus.INFEASIBLE,
            household_assignments={},
            guest_assignments={},
            units=units,
            unit_domains=domains,
            diagnostics=[
                "Exhaustive constraint search confirmed no valid table assignment satisfies all hard constraints simultaneously."
            ],
        )

    hh_assign: dict[str, str | None] = {}
    guest_assign: dict[str, str | None] = {}
    for unit in units:
        tid = assigned_unit_table[unit.unit_id]
        for hid in unit.household_ids:
            hh_assign.setdefault(hid, tid)
        for gid in unit.guest_ids:
            guest_assign[gid] = tid

    return FeasibleSearchResult(
        status=SolverStatus.VALID,
        household_assignments=hh_assign,
        guest_assignments=guest_assign,
        units=units,
        unit_domains=domains,
        diagnostics=[],
    )