from collections import defaultdict
from dataclasses import dataclass

from app.domain.enums import (
    SolverMode,
    SolverStatus,
    ThermalZone,
    ViolationSeverity,
    ViolationType,
)
from app.domain.event import Event
from app.domain.plan import HardViolation, ValidationReport
from app.solver.constraints import ProblemContext


@dataclass
class PreflightResult:
    """Output of Stage A input validation and feasibility pre-checks."""

    status_override: SolverStatus | None
    diagnostics: list[str]
    domains: dict[str, list[str]]


def run_preflight_checks(
    event: Event, mode: SolverMode = SolverMode.RESPECT_LOCKS
) -> PreflightResult:
    """Stage A: Validate inputs and detect impossible constraint combinations early."""
    diagnostics: list[str] = []

    if event.venue is None:
        return PreflightResult(
            status_override=SolverStatus.INVALID_INPUT,
            diagnostics=["Event has no venue configured."],
            domains={},
        )

    attending = event.get_attending_guests()
    if attending and not event.venue.tables:
        return PreflightResult(
            status_override=SolverStatus.INFEASIBLE,
            diagnostics=["Venue has zero tables, so attending guests cannot be seated."],
            domains={},
        )

    ctx = ProblemContext.build(event, mode=mode)

    # 1. Input consistency checks -> INVALID_INPUT
    for gid in sorted(ctx.attending_guests_by_id.keys()):
        guest = ctx.attending_guests_by_id[gid]
        if guest.id not in ctx.guest_to_household:
            diagnostics.append(
                f"Guest '{guest.full_name}' ({guest.id}) does not belong to any household."
            )
        if (
            guest.companion_guest_id
            and guest.companion_guest_id not in ctx.guests_by_id
        ):
            diagnostics.append(
                f"Guest '{guest.full_name}' references unknown companion_guest_id "
                f"'{guest.companion_guest_id}'."
            )
        if (
            mode == SolverMode.RESPECT_LOCKS
            and guest.locked_seat
            and guest.assigned_table_id
            and guest.assigned_table_id not in ctx.tables_by_id
        ):
            diagnostics.append(
                f"Locked guest '{guest.full_name}' references unknown table "
                f"'{guest.assigned_table_id}'."
            )

    for hh_id in sorted(ctx.household_specs.keys()):
        spec = ctx.household_specs[hh_id]
        hh = spec.household
        if hh.pinned_table_id and hh.pinned_table_id not in ctx.tables_by_id:
            diagnostics.append(
                f"Household '{hh.name}' is pinned to unknown table '{hh.pinned_table_id}'."
            )
        if spec.effective_enforce_integrity and mode == SolverMode.RESPECT_LOCKS:
            locked_tids = {
                g.assigned_table_id
                for g in spec.attending_guests
                if g.locked_seat and g.assigned_table_id
            }
            if len(locked_tids) > 1:
                diagnostics.append(
                    f"Household '{hh.name}' has locked guests pinned to multiple different tables."
                )
            if hh.pinned_table_id and locked_tids and hh.pinned_table_id not in locked_tids:
                diagnostics.append(
                    f"Household '{hh.name}' pin conflicts with locked guest table assignment."
                )

    if diagnostics:
        return PreflightResult(
            status_override=SolverStatus.INVALID_INPUT,
            diagnostics=diagnostics,
            domains={},
        )

    # 2. Global capacity & clearance checks -> INFEASIBLE
    total_units_needed = sum(s.total_seat_units for s in ctx.household_specs.values())
    total_table_capacity = sum(t.capacity for t in ctx.tables_by_id.values())
    if total_units_needed > total_table_capacity:
        diagnostics.append(
            f"Total seat units needed ({total_units_needed}, including wheelchair clearance) "
            f"exceed total venue capacity ({total_table_capacity})."
        )

    total_wc_needed = sum(s.wheelchair_slots_needed for s in ctx.household_specs.values())
    total_wc_cap = sum(t.wheelchair_capacity or 0 for t in ctx.tables_by_id.values())
    if total_wc_needed > total_wc_cap:
        diagnostics.append(
            f"Too few wheelchair-accessible spaces: need {total_wc_needed}, "
            f"but venue provides {total_wc_cap}."
        )

    step_free_units_needed = sum(
        s.total_seat_units
        for s in ctx.household_specs.values()
        if s.effective_enforce_integrity and s.requires_step_free
    ) + sum(
        g.seat_units or 1
        for s in ctx.household_specs.values()
        if not s.effective_enforce_integrity
        for g in s.attending_guests
        if g.requires_step_free()
    )
    step_free_capacity = sum(
        t.capacity for t in ctx.tables_by_id.values() if t.step_free
    )
    if step_free_units_needed > step_free_capacity:
        diagnostics.append(
            f"Too few step-free seats: need {step_free_units_needed} units, "
            f"available {step_free_capacity}."
        )

    warm_units_needed = sum(
        s.total_seat_units
        for s in ctx.household_specs.values()
        if s.effective_enforce_integrity and s.has_cold_sensitive
    ) + sum(
        g.seat_units or 1
        for s in ctx.household_specs.values()
        if not s.effective_enforce_integrity
        for g in s.attending_guests
        if g.cold_sensitive or g.id in ctx.hard_cold_sensitive_guests
    )
    non_draughty_cap = sum(
        t.capacity
        for t in ctx.tables_by_id.values()
        if t.thermal_zone != ThermalZone.DRAUGHTY
    )
    if warm_units_needed > non_draughty_cap:
        diagnostics.append(
            f"Cold-sensitive guests require {warm_units_needed} non-draughty units, "
            f"but only {non_draughty_cap} exist."
        )

    # 3. Per-household domain & internal contradiction checks
    domains: dict[str, list[str]] = {}
    pinned_units_by_table: dict[str, int] = defaultdict(int)
    pinned_wc_by_table: dict[str, int] = defaultdict(int)
    pinned_guests_by_table: dict[str, list[str]] = defaultdict(list)

    for hh_id in sorted(ctx.household_specs.keys()):
        spec = ctx.household_specs[hh_id]
        if spec.effective_enforce_integrity:
            for i, g1 in enumerate(spec.attending_guests):
                for g2 in spec.attending_guests[i + 1 :]:
                    if ctx.are_guests_separated(g1.id, g2.id):
                        diagnostics.append(
                            f"Household '{spec.household.name}' enforces integrity, "
                            f"but '{g1.full_name}' and '{g2.full_name}' have a keep-apart rule."
                        )

            compat = ctx.compatible_tables_for_household(hh_id)
            domains[hh_id] = [t.id for t in compat]

            if not compat:
                reasons: list[str] = []
                max_cap = max((t.capacity for t in ctx.tables_by_id.values()), default=0)
                if spec.pinned_table_id:
                    reasons.append(
                        f"pinned table '{spec.pinned_table_id}' cannot satisfy its capacity/access/thermal/rule requirements"
                    )
                elif spec.total_seat_units > max_cap:
                    reasons.append(
                        f"needs {spec.total_seat_units} seat units, larger than largest table ({max_cap})"
                    )
                if spec.has_cold_sensitive and not any(
                    t.thermal_zone != ThermalZone.DRAUGHTY for t in ctx.tables_by_id.values()
                ):
                    reasons.append("cold-sensitive household has no non-draughty table")
                if spec.requires_step_free and not any(
                    t.step_free for t in ctx.tables_by_id.values()
                ):
                    reasons.append("requires a step-free table, none available")
                if not reasons:
                    reasons.append(
                        "no single table satisfies all combined capacity, access, thermal, and required location rules"
                    )
                diagnostics.append(
                    f"Household '{spec.household.name}' has no compatible tables: {'; '.join(reasons)}."
                )

            if spec.pinned_table_id:
                pinned_units_by_table[spec.pinned_table_id] += spec.total_seat_units
                pinned_wc_by_table[spec.pinned_table_id] += spec.wheelchair_slots_needed
                pinned_guests_by_table[spec.pinned_table_id].extend(
                    g.id for g in spec.attending_guests
                )
        else:
            domains[hh_id] = [t.id for t in ctx.tables_by_id.values()]

    # 4. Pinned table conflicts
    for tid in sorted(pinned_units_by_table.keys()):
        used_units = pinned_units_by_table[tid]
        table = ctx.tables_by_id.get(tid)
        if not table:
            continue
        if used_units > table.capacity:
            diagnostics.append(
                f"Pinned households at '{table.name}' exceed capacity ({used_units}/{table.capacity})."
            )
        if pinned_wc_by_table[tid] > (table.wheelchair_capacity or 0):
            diagnostics.append(
                f"Pinned households at '{table.name}' exceed wheelchair clearance "
                f"({pinned_wc_by_table[tid]}/{table.wheelchair_capacity})."
            )
        pgids = sorted(pinned_guests_by_table[tid])
        for i, g1 in enumerate(pgids):
            for g2 in pgids[i + 1 :]:
                if ctx.are_guests_separated(g1, g2):
                    diagnostics.append(
                        f"Pinned placement conflict at '{table.name}': "
                        f"'{ctx.guests_by_id[g1].full_name}' and '{ctx.guests_by_id[g2].full_name}' "
                        f"have a hard keep-apart rule."
                    )

    # 5. Required keep-together / keep-family-together groups vs keep-apart & table capacity
    for grp in ctx.hard_together_groups:
        g_list = sorted(grp)
        for i, g1 in enumerate(g_list):
            for g2 in g_list[i + 1 :]:
                if ctx.are_guests_separated(g1, g2):
                    diagnostics.append(
                        f"Contradictory rules: '{ctx.guests_by_id[g1].full_name}' and "
                        f"'{ctx.guests_by_id[g2].full_name}' must be both kept together and kept apart."
                    )

        expanded_gids: set[str] = set(g_list)
        for gid in g_list:
            hid = ctx.guest_to_household.get(gid)
            if hid and hid in ctx.household_specs:
                spec = ctx.household_specs[hid]
                if spec.effective_enforce_integrity:
                    expanded_gids.update(g.id for g in spec.attending_guests)

        grp_guests = [
            ctx.attending_guests_by_id[gid] for gid in sorted(expanded_gids)
        ]
        grp_units = sum(g.seat_units or 1 for g in grp_guests)
        grp_wc = sum(1 for g in grp_guests if g.requires_wheelchair_slot())
        grp_step_free = any(g.requires_step_free() for g in grp_guests)
        grp_cold = any(
            g.cold_sensitive or g.id in ctx.hard_cold_sensitive_guests
            for g in grp_guests
        )

        eligible = [
            t
            for t in ctx.tables_by_id.values()
            if t.capacity >= grp_units
            and (t.wheelchair_capacity or 0) >= grp_wc
            and (not grp_step_free or t.step_free)
            and (not grp_cold or t.thermal_zone != ThermalZone.DRAUGHTY)
            and all(
                ctx.table_matches_guest_hard_filters(g.id, t) for g in grp_guests
            )
        ]
        if not eligible:
            diagnostics.append(
                f"Required keep-together / family group ({grp_units} seat units) "
                f"cannot fit together on any single compatible table."
            )

    if diagnostics:
        return PreflightResult(
            status_override=SolverStatus.INFEASIBLE,
            diagnostics=diagnostics,
            domains=domains,
        )

    return PreflightResult(status_override=None, diagnostics=[], domains=domains)


def validate_plan(
    event: Event,
    household_assignments: dict[str, str | None],
    guest_assignments: dict[str, str | None],
    mode: SolverMode = SolverMode.RESPECT_LOCKS,
) -> ValidationReport:
    """Stage D: Independent hard-constraint validator (never trusts optimizer scores)."""
    ctx = ProblemContext.build(event, mode=mode)
    violations: list[HardViolation] = []
    checked = [
        "declined_guests_excluded",
        "all_attending_guests_assigned",
        "table_capacity_and_wheelchair_clearance",
        "wheelchair_and_step_free_access",
        "cold_sensitive_away_from_draughty",
        "household_integrity_and_keep_family_together",
        "pinned_placements",
        "hard_keep_apart_pairs",
        "hard_keep_together_and_companions",
        "required_zone_area_and_warmth_rules",
    ]

    for guest in sorted(event.guests, key=lambda g: g.id):
        if not guest.is_attending():
            assigned = guest_assignments.get(guest.id)
            if assigned is not None:
                violations.append(
                    HardViolation(
                        id=f"declined-{guest.id}",
                        severity=ViolationSeverity.HIGH,
                        type=ViolationType.DECLINED_GUEST_SEATED,
                        title=f"Declined guest '{guest.full_name}' was seated",
                        detail=f"Guest '{guest.full_name}' declined RSVP and must not occupy table '{assigned}'.",
                        table_id=assigned,
                        guest_ids=[guest.id],
                    )
                )

    guests_at_table: dict[str, list[str]] = defaultdict(list)
    for gid in sorted(ctx.attending_guests_by_id.keys()):
        guest = ctx.attending_guests_by_id[gid]
        tid = guest_assignments.get(gid)
        if tid is None or tid not in ctx.tables_by_id:
            violations.append(
                HardViolation(
                    id=f"unassigned-{gid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.HOUSEHOLD_SPLIT,
                    title=f"Attending guest '{guest.full_name}' has no valid table",
                    detail=f"Assigned table '{tid}' is missing or invalid.",
                    household_id=ctx.guest_to_household.get(gid),
                    guest_ids=[gid],
                )
            )
            continue

        guests_at_table[tid].append(gid)
        table = ctx.tables_by_id[tid]

        if guest.requires_step_free() and not table.step_free:
            violations.append(
                HardViolation(
                    id=f"stepfree-{gid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.ACCESSIBILITY_MISMATCH,
                    title=f"Accessibility mismatch for '{guest.full_name}'",
                    detail=f"Requires {guest.accessibility}, but '{table.name}' is not step-free.",
                    table_id=table.id,
                    household_id=ctx.guest_to_household.get(gid),
                    guest_ids=[gid],
                )
            )

        if (
            guest.cold_sensitive or gid in ctx.hard_cold_sensitive_guests
        ) and table.thermal_zone == ThermalZone.DRAUGHTY:
            violations.append(
                HardViolation(
                    id=f"cold-{gid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.COLD_SENSITIVE_IN_DRAUGHTY,
                    title=f"Cold-sensitive guest '{guest.full_name}' placed in draughty zone",
                    detail=f"Table '{table.name}' is marked draughty.",
                    table_id=table.id,
                    household_id=ctx.guest_to_household.get(gid),
                    guest_ids=[gid],
                )
            )

        if not ctx.table_matches_guest_hard_filters(gid, table):
            violations.append(
                HardViolation(
                    id=f"req-filter-{gid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.ACCESSIBILITY_MISMATCH,
                    title=f"Required zone/comfort rule violated for '{guest.full_name}'",
                    detail=f"Table '{table.name}' does not match required area, proximity, warmth, or heater constraint.",
                    table_id=table.id,
                    household_id=ctx.guest_to_household.get(gid),
                    guest_ids=[gid],
                )
            )

    for tid in sorted(guests_at_table.keys()):
        gids = sorted(guests_at_table[tid])
        table = ctx.tables_by_id[tid]
        used_units = sum(ctx.attending_guests_by_id[gid].seat_units or 1 for gid in gids)
        if used_units > table.capacity:
            violations.append(
                HardViolation(
                    id=f"cap-{tid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.CAPACITY_EXCEEDED,
                    title=f"'{table.name}' exceeds capacity",
                    detail=f"Occupied {used_units} seat units (capacity {table.capacity}).",
                    table_id=table.id,
                    guest_ids=gids,
                )
            )

        wc_used = sum(
            1
            for gid in gids
            if ctx.attending_guests_by_id[gid].requires_wheelchair_slot()
        )
        if wc_used > (table.wheelchair_capacity or 0):
            violations.append(
                HardViolation(
                    id=f"wc-{tid}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.WHEELCHAIR_CLEARANCE_EXCEEDED,
                    title=f"'{table.name}' exceeds wheelchair clearance",
                    detail=f"{wc_used} wheelchair slots used (max {table.wheelchair_capacity}).",
                    table_id=table.id,
                    guest_ids=gids,
                )
            )

        for i, g1 in enumerate(gids):
            for g2 in gids[i + 1 :]:
                if ctx.are_guests_separated(g1, g2):
                    violations.append(
                        HardViolation(
                            id=f"sep-{tid}-{g1}-{g2}",
                            severity=ViolationSeverity.HIGH,
                            type=ViolationType.SEPARATION_VIOLATION,
                            title=f"Keep-apart rule violated at '{table.name}'",
                            detail=(
                                f"'{ctx.attending_guests_by_id[g1].full_name}' and "
                                f"'{ctx.attending_guests_by_id[g2].full_name}' are seated together."
                            ),
                            table_id=table.id,
                            guest_ids=[g1, g2],
                        )
                    )

    for hh_id in sorted(ctx.household_specs.keys()):
        spec = ctx.household_specs[hh_id]
        assigned_tables = {guest_assignments.get(g.id) for g in spec.attending_guests}
        if spec.effective_enforce_integrity and len(assigned_tables) > 1:
            violations.append(
                HardViolation(
                    id=f"hh-split-{hh_id}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.HOUSEHOLD_SPLIT,
                    title=f"Household '{spec.household.name}' was split across tables",
                    detail=f"Members spread across {len(assigned_tables)} tables.",
                    household_id=hh_id,
                    guest_ids=[g.id for g in spec.attending_guests],
                )
            )

        hh_table = household_assignments.get(hh_id)
        if spec.pinned_table_id is not None:
            if hh_table != spec.pinned_table_id or assigned_tables != {spec.pinned_table_id}:
                violations.append(
                    HardViolation(
                        id=f"pin-{hh_id}",
                        severity=ViolationSeverity.HIGH,
                        type=ViolationType.PINNED_PLACEMENT_VIOLATED,
                        title=f"Pinned placement violated for '{spec.household.name}'",
                        detail=f"Must stay at '{spec.pinned_table_id}', got '{hh_table}'.",
                        table_id=spec.pinned_table_id,
                        household_id=hh_id,
                        guest_ids=[g.id for g in spec.attending_guests],
                    )
                )

    for idx, grp in enumerate(ctx.hard_together_groups):
        tables_for_grp = {guest_assignments.get(gid) for gid in grp}
        if len(tables_for_grp) > 1 or None in tables_for_grp:
            names = ", ".join(
                ctx.attending_guests_by_id[gid].full_name for gid in sorted(grp)
            )
            violations.append(
                HardViolation(
                    id=f"tog-{idx}",
                    severity=ViolationSeverity.HIGH,
                    type=ViolationType.KEEP_TOGETHER_SPLIT,
                    title="Required keep-together / family group was separated",
                    detail=f"Guests ({names}) are not seated at the same table.",
                    guest_ids=sorted(grp),
                )
            )

    is_valid = len(violations) == 0
    summary = (
        "All hard constraints satisfied (0 violations)."
        if is_valid
        else f"Validation failed with {len(violations)} hard constraint violation(s)."
    )
    return ValidationReport(
        is_valid=is_valid,
        hard_violations=violations,
        checked_constraints=checked,
        summary=summary,
    )