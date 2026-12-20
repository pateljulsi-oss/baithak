from collections import defaultdict
from dataclasses import dataclass, field

from app.domain.enums import RuleType, SolverMode, ThermalZone, ZoneProximity
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingTable


@dataclass
class HouseholdSpec:
    """Resolved resource and constraint profile for an attending household."""

    household: Household
    attending_guests: list[Guest]
    total_seat_units: int
    wheelchair_slots_needed: int
    requires_step_free: bool
    has_cold_sensitive: bool
    pinned_table_id: str | None
    is_vip: bool
    effective_enforce_integrity: bool


@dataclass
class ProblemContext:
    """Normalized, read-only view of an event used by preflight, solver, and validator."""

    event: Event
    mode: SolverMode
    tables_by_id: dict[str, SeatingTable]
    guests_by_id: dict[str, Guest]
    attending_guests_by_id: dict[str, Guest]
    households_by_id: dict[str, Household]
    household_specs: dict[str, HouseholdSpec]
    guest_to_household: dict[str, str]
    global_household_integrity_required: bool = False
    hard_separate_pairs: set[tuple[str, str]] = field(default_factory=set)
    hard_together_groups: list[set[str]] = field(default_factory=list)
    hard_rules: list[SeatingRule] = field(default_factory=list)
    soft_rules: list[SeatingRule] = field(default_factory=list)
    hard_required_proximities: dict[str, set[ZoneProximity]] = field(default_factory=dict)
    hard_required_areas: dict[str, set[str]] = field(default_factory=dict)
    hard_required_warm_guests: set[str] = field(default_factory=set)
    hard_required_heater_guests: set[str] = field(default_factory=set)
    hard_cold_sensitive_guests: set[str] = field(default_factory=set)

    @classmethod
    def build(cls, event: Event, mode: SolverMode = SolverMode.RESPECT_LOCKS) -> "ProblemContext":
        tables = sorted(
            (event.venue.tables if event.venue else []),
            key=lambda t: t.id,
        )
        tables_by_id = {t.id: t for t in tables}

        sorted_guests = sorted(event.guests, key=lambda g: g.id)
        guests_by_id = {g.id: g for g in sorted_guests}
        attending_guests_by_id = {g.id: g for g in sorted_guests if g.is_attending()}

        sorted_households = sorted(event.households, key=lambda h: h.id)
        households_by_id = {h.id: h for h in sorted_households}

        sorted_rules = sorted(event.rules, key=lambda r: r.id)
        hard_rules = [r for r in sorted_rules if r.is_hard()]
        soft_rules = [r for r in sorted_rules if r.enabled and not r.is_hard()]

        # A global Required KEEP_FAMILY_TOGETHER / KEEP_HOUSEHOLD_TOGETHER rule (with no
        # specific guest_ids/household_ids) enforces integrity on every explicit Household.
        global_hh_required = any(
            r.type in (RuleType.KEEP_FAMILY_TOGETHER, RuleType.KEEP_HOUSEHOLD_TOGETHER)
            and not r.guest_ids
            and not r.household_ids
            for r in hard_rules
        )

        guest_to_household: dict[str, str] = {}
        for h in sorted_households:
            for gid in sorted(h.guest_ids):
                guest_to_household[gid] = h.id
        for g in sorted_guests:
            if g.household_id and g.id not in guest_to_household:
                guest_to_household[g.id] = g.household_id

        hard_cold_sensitive_guests: set[str] = {
            g.id for g in attending_guests_by_id.values() if g.cold_sensitive
        }
        for rule in hard_rules:
            if rule.type == RuleType.COLD_SENSITIVE_AWAY_FROM_DRAUGHTY:
                for gid in rule.guest_ids:
                    if gid in attending_guests_by_id:
                        hard_cold_sensitive_guests.add(gid)
                for hh_id in rule.household_ids:
                    hh = households_by_id.get(hh_id)
                    if hh:
                        for gid in hh.guest_ids:
                            if gid in attending_guests_by_id:
                                hard_cold_sensitive_guests.add(gid)

        household_specs: dict[str, HouseholdSpec] = {}
        for h in sorted_households:
            attending = [
                attending_guests_by_id[gid]
                for gid in sorted(set(h.guest_ids))
                if gid in attending_guests_by_id
            ]
            seen_gids = {g.id for g in attending}
            for g in attending_guests_by_id.values():
                if g.household_id == h.id and g.id not in seen_gids:
                    attending.append(g)
                    seen_gids.add(g.id)
            attending.sort(key=lambda g: g.id)

            if not attending:
                continue

            pinned_tid = h.pinned_table_id
            if pinned_tid is None and mode == SolverMode.RESPECT_LOCKS:
                locked_tables = {
                    g.assigned_table_id
                    for g in attending
                    if g.locked_seat and g.assigned_table_id
                }
                if len(locked_tables) == 1:
                    pinned_tid = next(iter(locked_tables))

            household_specs[h.id] = HouseholdSpec(
                household=h,
                attending_guests=attending,
                total_seat_units=sum(g.seat_units or 1 for g in attending),
                wheelchair_slots_needed=sum(
                    1 for g in attending if g.requires_wheelchair_slot()
                ),
                requires_step_free=any(g.requires_step_free() for g in attending),
                has_cold_sensitive=any(
                    g.cold_sensitive or g.id in hard_cold_sensitive_guests
                    for g in attending
                ),
                pinned_table_id=pinned_tid,
                is_vip=h.is_vip or any(g.is_vip for g in attending),
                effective_enforce_integrity=h.enforce_integrity or global_hh_required,
            )

        hard_separate_pairs: set[tuple[str, str]] = set()
        hard_together_groups: list[set[str]] = []
        hard_required_proximities: dict[str, set[ZoneProximity]] = defaultdict(set)
        hard_required_areas: dict[str, set[str]] = defaultdict(set)
        hard_required_warm_guests: set[str] = set()
        hard_required_heater_guests: set[str] = set()

        for g in attending_guests_by_id.values():
            if g.companion_guest_id and g.companion_guest_id in attending_guests_by_id:
                hard_together_groups.append({g.id, g.companion_guest_id})

        for rule in hard_rules:
            expanded_gids: list[str] = [
                gid for gid in rule.guest_ids if gid in attending_guests_by_id
            ]
            for hh_id in rule.household_ids:
                spec = household_specs.get(hh_id)
                if spec:
                    expanded_gids.extend(g.id for g in spec.attending_guests)

            if rule.type == RuleType.SEPARATE:
                entity_groups: list[list[str]] = [
                    [gid] for gid in rule.guest_ids if gid in attending_guests_by_id
                ]
                for hh_id in rule.household_ids:
                    spec = household_specs.get(hh_id)
                    if spec and spec.attending_guests:
                        entity_groups.append([g.id for g in spec.attending_guests])

                for i, grp_a in enumerate(entity_groups):
                    for grp_b in entity_groups[i + 1 :]:
                        for g1 in grp_a:
                            for g2 in grp_b:
                                if g1 != g2:
                                    hard_separate_pairs.add((min(g1, g2), max(g1, g2)))

            elif rule.type in (
                RuleType.KEEP_TOGETHER,
                RuleType.COMPANION_REQUIRED,
                RuleType.KEEP_FAMILY_TOGETHER,
                RuleType.KEEP_HOUSEHOLD_TOGETHER,
            ):
                if len(expanded_gids) >= 2:
                    hard_together_groups.append(set(expanded_gids))

            elif rule.type in (RuleType.PREFER_STAGE_ZONE, RuleType.VIP_STAGE_PROXIMITY):
                desired = rule.target_proximity or ZoneProximity.NEAR_STAGE
                for gid in expanded_gids:
                    hard_required_proximities[gid].add(desired)

            elif rule.type == RuleType.PREFER_AREA and rule.target_area_id:
                for gid in expanded_gids:
                    hard_required_areas[gid].add(rule.target_area_id)

            elif rule.type == RuleType.PREFER_WARM_SEATING:
                hard_required_warm_guests.update(expanded_gids)

            elif rule.type == RuleType.PREFER_HEATER_PROXIMITY:
                hard_required_heater_guests.update(expanded_gids)

        return cls(
            event=event,
            mode=mode,
            tables_by_id=tables_by_id,
            guests_by_id=guests_by_id,
            attending_guests_by_id=attending_guests_by_id,
            households_by_id=households_by_id,
            household_specs=household_specs,
            guest_to_household=guest_to_household,
            global_household_integrity_required=global_hh_required,
            hard_separate_pairs=hard_separate_pairs,
            hard_together_groups=hard_together_groups,
            hard_rules=hard_rules,
            soft_rules=soft_rules,
            hard_required_proximities=dict(hard_required_proximities),
            hard_required_areas=dict(hard_required_areas),
            hard_required_warm_guests=hard_required_warm_guests,
            hard_required_heater_guests=hard_required_heater_guests,
            hard_cold_sensitive_guests=hard_cold_sensitive_guests,
        )

    def are_guests_separated(self, guest_a: str, guest_b: str) -> bool:
        if guest_a == guest_b:
            return False
        return (min(guest_a, guest_b), max(guest_a, guest_b)) in self.hard_separate_pairs

    def table_matches_guest_hard_filters(self, guest_id: str, table: SeatingTable) -> bool:
        req_prox = self.hard_required_proximities.get(guest_id)
        if req_prox and table.proximity not in req_prox:
            return False
        req_areas = self.hard_required_areas.get(guest_id)
        if req_areas and table.area_id not in req_areas:
            return False
        if guest_id in self.hard_required_warm_guests and table.thermal_zone != ThermalZone.WARM:
            return False
        if guest_id in self.hard_required_heater_guests and not table.near_heater:
            return False
        return True

    def compatible_tables_for_household(self, hh_id: str) -> list[SeatingTable]:
        """Return tables satisfying a household's static hard constraints."""
        spec = self.household_specs[hh_id]
        compatible: list[SeatingTable] = []

        for table in self.tables_by_id.values():
            if spec.pinned_table_id is not None and table.id != spec.pinned_table_id:
                continue
            if spec.total_seat_units > table.capacity:
                continue
            if spec.wheelchair_slots_needed > (table.wheelchair_capacity or 0):
                continue
            if spec.requires_step_free and not table.step_free:
                continue
            if spec.has_cold_sensitive and table.thermal_zone == ThermalZone.DRAUGHTY:
                continue
            if not all(
                self.table_matches_guest_hard_filters(g.id, table)
                for g in spec.attending_guests
            ):
                continue
            compatible.append(table)

        return compatible