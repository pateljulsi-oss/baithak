import csv
import hashlib
import io
import secrets
import uuid

from app.config import get_settings
from app.core.auth import AuthenticatedOrganiser, authorize_event_access
from app.domain.enums import (
    AccessibilityNeed,
    AgeGroup,
    GuestCategory,
    RSVPStatus,
    SeatingPreference,
    SolverStatus,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.repositories.base import EventRepository, NotFoundError
from app.schemas.events import (
    CreateEventRequest,
    CreateRuleRequest,
    CsvImportRequest,
    EventListResponse,
    GuestInput,
    HouseholdInput,
    UpdateHouseholdRequest,
    UpdateVenueRequest,
    UpsertHouseholdsRequest,
)


def _new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def _hash_lookup_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()


def _to_guest(item: GuestInput, resolved_household_id: str) -> Guest:
    guest_id = item.id or _new_id("gst")
    return Guest(
        id=guest_id,
        full_name=item.full_name.strip(),
        title=item.title,
        category=item.category,
        household_id=resolved_household_id,
        family_group=item.family_group,
        wedding_side=item.wedding_side,
        age_group=item.age_group,
        is_elderly=item.is_elderly,
        is_child=item.is_child,
        cold_sensitive=item.cold_sensitive,
        is_vip=item.is_vip,
        rsvp_status=item.rsvp_status,
        dietary=item.dietary,
        accessibility=item.accessibility,
        seat_units=item.seat_units,
        companion_guest_id=item.companion_guest_id,
        seating_preference=item.seating_preference,
        notes=item.notes,
        assigned_table_id=item.assigned_table_id,
        locked_seat=item.locked_seat,
    )


class EventService:
    """Coordinates Event, Venue, Household, Guest, Rule, and Public Lookup operations."""

    def __init__(self, repository: EventRepository) -> None:
        self._repo = repository
        self._settings = get_settings()

    def create_event(
        self, req: CreateEventRequest, organiser: AuthenticatedOrganiser
    ) -> Event:
        event = Event(
            id=req.id or _new_id("evt"),
            owner_sub=organiser.sub,
            name=req.name.strip(),
            event_date=req.event_date.strip(),
            city=req.city.strip(),
            couple_names=req.couple_names.strip(),
        )
        return self._repo.create_event(event)

    def get_event(
        self, event_id: str, organiser: AuthenticatedOrganiser
    ) -> Event:
        event = self._repo.get_event(event_id)
        authorize_event_access(event.owner_sub, organiser)
        return event

    def delete_event(
        self, event_id: str, organiser: AuthenticatedOrganiser
    ) -> dict[str, str | bool]:
        event = self.get_event(event_id, organiser)
        self._repo.delete_event(event.id)
        return {
            "deleted": True,
            "event_id": event.id,
            "message": "Event and all associated guests, rules, plans, and public lookup tokens deleted.",
        }

    def list_events(
        self,
        organiser: AuthenticatedOrganiser,
        limit: int = 50,
        offset: int = 0,
    ) -> EventListResponse:
        owned = self._repo.list_events_by_owner(
            owner_sub=organiser.sub, limit=1000, offset=0
        )
        sliced = owned[offset : offset + limit]
        return EventListResponse(
            events=sliced,
            total=len(owned),
            limit=limit,
            offset=offset,
        )

    def update_venue(
        self,
        event_id: str,
        req: UpdateVenueRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        if len(req.venue.tables) > self._settings.max_tables_per_event:
            raise ValueError(
                f"Too many tables ({len(req.venue.tables)}). "
                f"Maximum allowed is {self._settings.max_tables_per_event}."
            )
        return self._repo.save_venue(
            event_id=event_id,
            venue=req.venue,
            expected_revision=req.expected_revision,
        )

    def add_households_and_guests(
        self,
        event_id: str,
        req: UpsertHouseholdsRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        current = self.get_event(event_id, organiser)
        hh_map: dict[str, Household] = {h.id: h for h in current.households}
        new_or_updated_households: dict[str, Household] = {}
        new_or_updated_guests: list[Guest] = []

        for hh_in in req.households:
            if (
                hh_in.pinned_table_id
                and current.venue is not None
                and current.venue.get_table(hh_in.pinned_table_id) is None
            ):
                raise ValueError(
                    f"Household '{hh_in.name}' cannot be pinned to unknown table '{hh_in.pinned_table_id}'."
                )

            hh_id = hh_in.id or _new_id("hh")
            existing = hh_map.get(hh_id)
            guest_ids = list(existing.guest_ids) if existing else []

            for g_in in hh_in.guests:
                guest = _to_guest(g_in, resolved_household_id=hh_id)
                new_or_updated_guests.append(guest)
                if guest.id not in guest_ids:
                    guest_ids.append(guest.id)

            hh = Household(
                id=hh_id,
                name=hh_in.name.strip(),
                guest_ids=guest_ids,
                enforce_integrity=hh_in.enforce_integrity,
                pinned_table_id=hh_in.pinned_table_id,
                is_vip=hh_in.is_vip,
                importance_weight=hh_in.importance_weight,
                notes=hh_in.notes,
            )
            hh_map[hh.id] = hh
            new_or_updated_households[hh.id] = hh

        for g_in in req.guests:
            if g_in.household_id:
                target_hh = hh_map.get(g_in.household_id)
                if target_hh is None:
                    raise ValueError(
                        f"Guest '{g_in.full_name}' references unknown household_id '{g_in.household_id}'."
                    )
                guest = _to_guest(g_in, resolved_household_id=target_hh.id)
                if guest.id not in target_hh.guest_ids:
                    target_hh.guest_ids.append(guest.id)
                new_or_updated_households[target_hh.id] = target_hh
                new_or_updated_guests.append(guest)
            else:
                hh_id = _new_id("hh")
                guest = _to_guest(g_in, resolved_household_id=hh_id)
                hh = Household(
                    id=hh_id,
                    name=f"{guest.full_name} Household",
                    guest_ids=[guest.id],
                    enforce_integrity=True,
                    is_vip=guest.is_vip,
                )
                hh_map[hh.id] = hh
                new_or_updated_households[hh.id] = hh
                new_or_updated_guests.append(guest)

        projected_guest_ids = {g.id for g in current.guests} | {
            g.id for g in new_or_updated_guests
        }
        if len(projected_guest_ids) > self._settings.max_guests_per_event:
            raise ValueError(
                f"Guest count ({len(projected_guest_ids)}) exceeds event limit "
                f"({self._settings.max_guests_per_event})."
            )

        return self._repo.upsert_households_and_guests(
            event_id=event_id,
            households=list(new_or_updated_households.values()),
            guests=new_or_updated_guests,
            expected_revision=req.expected_revision,
            import_id=req.import_id,
        )

    def import_guests_csv(
        self,
        event_id: str,
        req: CsvImportRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        reader = csv.DictReader(io.StringIO(req.csv_text.lstrip("\ufeff")))
        if not reader.fieldnames:
            raise ValueError("CSV input is empty or missing a header row.")

        def _get(row: dict[str, str], *keys: str) -> str:
            normalized = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
            for key in keys:
                val = normalized.get(key.lower(), "")
                if val:
                    return val
            return ""

        grouped_by_hh: dict[str, tuple[str, list[GuestInput]]] = {}
        standalone_guests: list[GuestInput] = []

        for idx, raw_row in enumerate(reader, start=2):
            full_name = _get(raw_row, "Full Name", "Name", "Guest Name")
            if not full_name:
                raise ValueError(f"CSV row {idx} is missing required 'Full Name'.")

            raw_cat = _get(raw_row, "Category") or GuestCategory.BRIDE_FAMILY.value
            raw_side = _get(raw_row, "Wedding Side", "WeddingSide", "Side")
            if not raw_side:
                if raw_cat == GuestCategory.BRIDE_FAMILY.value:
                    raw_side = "Bride"
                elif raw_cat == GuestCategory.GROOM_FAMILY.value:
                    raw_side = "Groom"

            raw_rsvp = _get(raw_row, "RSVP", "RSVP Status") or RSVPStatus.CONFIRMED.value
            raw_age = _get(raw_row, "Age Group", "Age") or AgeGroup.ADULT.value
            raw_acc = _get(raw_row, "Accessibility", "Accessibility Need") or AccessibilityNeed.NONE.value
            raw_pref = _get(raw_row, "Preference", "Seating Preference") or SeatingPreference.NO_PREFERENCE.value
            raw_cold = _get(raw_row, "Cold Sensitive", "ColdSensitive").lower() in ("true", "yes", "1")
            raw_vip = _get(raw_row, "VIP", "Is VIP").lower() in ("true", "yes", "1")
            raw_hh_id = _get(raw_row, "Household ID", "HouseholdId")
            raw_hh_name = _get(raw_row, "Household Name", "Household")
            raw_fam = _get(raw_row, "Family Group", "FamilyGroup")

            g_input = GuestInput(
                full_name=full_name,
                title=_get(raw_row, "Relation / Role", "Title") or None,
                category=GuestCategory(raw_cat),
                family_group=raw_fam,
                wedding_side=raw_side or None,
                age_group=AgeGroup(raw_age),
                cold_sensitive=raw_cold,
                is_vip=raw_vip,
                rsvp_status=RSVPStatus(raw_rsvp),
                dietary=_get(raw_row, "Dietary", "Dietary Requirement") or "Vegetarian",
                accessibility=AccessibilityNeed(raw_acc),
                seating_preference=SeatingPreference(raw_pref),
                notes=_get(raw_row, "Notes") or None,
            )

            if raw_hh_id:
                hh_label = raw_hh_name or raw_fam or f"Household {raw_hh_id}"
                bucket = grouped_by_hh.setdefault(raw_hh_id, (hh_label, []))
                bucket[1].append(g_input)
            else:
                standalone_guests.append(g_input)

        hh_inputs = [
            HouseholdInput(id=hh_id, name=label, guests=guests)
            for hh_id, (label, guests) in grouped_by_hh.items()
        ]
        upsert_req = UpsertHouseholdsRequest(
            expected_revision=req.expected_revision,
            import_id=req.import_id,
            households=hh_inputs,
            guests=standalone_guests,
        )
        return self.add_households_and_guests(event_id, upsert_req, organiser)

    def update_household(
        self,
        event_id: str,
        household_id: str,
        req: UpdateHouseholdRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        current = self.get_event(event_id, organiser)
        existing_hh = current.get_household(household_id)
        if existing_hh is None:
            raise NotFoundError(
                f"Household '{household_id}' not found in event '{event_id}'."
            )

        if (
            not req.clear_pin
            and req.pinned_table_id is not None
            and current.venue is not None
            and current.venue.get_table(req.pinned_table_id) is None
        ):
            raise ValueError(
                f"Cannot pin household '{existing_hh.name}' to unknown table '{req.pinned_table_id}'."
            )

        existing_guest_map = {g.id: g for g in current.guests}
        updated_guests: list[Guest] = []
        guest_ids = list(existing_hh.guest_ids)

        for g_in in req.guests:
            guest = _to_guest(g_in, resolved_household_id=household_id)
            if guest.id in existing_guest_map or g_in.id is None:
                updated_guests.append(guest)
                if guest.id not in guest_ids:
                    guest_ids.append(guest.id)

        updated_hh = Household(
            id=existing_hh.id,
            name=req.name.strip() if req.name is not None else existing_hh.name,
            guest_ids=guest_ids,
            enforce_integrity=(
                req.enforce_integrity
                if req.enforce_integrity is not None
                else existing_hh.enforce_integrity
            ),
            pinned_table_id=(
                None
                if req.clear_pin
                else (
                    req.pinned_table_id
                    if req.pinned_table_id is not None
                    else existing_hh.pinned_table_id
                )
            ),
            is_vip=req.is_vip if req.is_vip is not None else existing_hh.is_vip,
            importance_weight=(
                req.importance_weight
                if req.importance_weight is not None
                else existing_hh.importance_weight
            ),
            notes=req.notes if req.notes is not None else existing_hh.notes,
        )

        return self._repo.update_household_and_guests(
            event_id=event_id,
            household=updated_hh,
            updated_guests=updated_guests,
            expected_revision=req.expected_revision,
        )

    def delete_guest(
        self,
        event_id: str,
        guest_id: str,
        expected_revision: int,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        return self._repo.delete_guest(
            event_id=event_id,
            guest_id=guest_id,
            expected_revision=expected_revision,
        )

    def add_rule(
        self,
        event_id: str,
        req: CreateRuleRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        rule = SeatingRule(
            id=req.id or _new_id("rule"),
            type=req.type,
            title=req.title.strip(),
            description=req.description.strip(),
            enabled=req.enabled,
            priority=req.priority,
            weight=req.weight,
            guest_ids=req.guest_ids,
            household_ids=req.household_ids,
            target_proximity=req.target_proximity,
            target_area_id=req.target_area_id,
            min_distance=req.min_distance,
        )
        return self._repo.add_rule(
            event_id=event_id,
            rule=rule,
            expected_revision=req.expected_revision,
        )

    def update_rule(
        self,
        event_id: str,
        rule_id: str,
        req: CreateRuleRequest,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        rule = SeatingRule(
            id=rule_id,
            type=req.type,
            title=req.title.strip(),
            description=req.description.strip(),
            enabled=req.enabled,
            priority=req.priority,
            weight=req.weight,
            guest_ids=req.guest_ids,
            household_ids=req.household_ids,
            target_proximity=req.target_proximity,
            target_area_id=req.target_area_id,
            min_distance=req.min_distance,
        )
        return self._repo.update_rule(
            event_id=event_id,
            rule=rule,
            expected_revision=req.expected_revision,
        )

    def delete_rule(
        self,
        event_id: str,
        rule_id: str,
        expected_revision: int,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        return self._repo.delete_rule(
            event_id=event_id,
            rule_id=rule_id,
            expected_revision=expected_revision,
        )

    def enable_public_lookup(
        self,
        event_id: str,
        expected_revision: int,
        organiser: AuthenticatedOrganiser,
    ) -> tuple[Event, str]:
        self.get_event(event_id, organiser)
        raw_token = secrets.token_urlsafe(24)
        token_hash = _hash_lookup_token(raw_token)
        updated = self._repo.set_public_lookup(
            event_id=event_id,
            token_hash=token_hash,
            enabled=True,
            expected_revision=expected_revision,
        )
        return updated, raw_token

    def revoke_public_lookup(
        self,
        event_id: str,
        expected_revision: int,
        organiser: AuthenticatedOrganiser,
    ) -> Event:
        self.get_event(event_id, organiser)
        return self._repo.set_public_lookup(
            event_id=event_id,
            token_hash=None,
            enabled=False,
            expected_revision=expected_revision,
        )

    def find_public_seat(self, raw_token: str, guest_name: str) -> dict[str, str | bool | None]:
        """Privacy-safe guest table lookup: reveals ONLY the guest's own table and area."""
        cleaned_name = " ".join(guest_name.strip().lower().split())
        if len(cleaned_name) < 2:
            raise ValueError("Please enter your full name to look up your table.")

        token_hash = _hash_lookup_token(raw_token)
        event = self._repo.resolve_public_lookup_event(token_hash)

        plans = self._repo.list_plans(event.id)
        latest_valid = next((p for p in plans if p.status == SolverStatus.VALID), None)
        if latest_valid is None:
            return {
                "found": False,
                "event_name": None,
                "guest_name": None,
                "table_name": None,
                "area_name": None,
                "message": "Seating plan is not published yet. Please check with the welcome desk.",
            }

        matching_guest = next(
            (
                g
                for g in event.get_attending_guests()
                if " ".join(g.full_name.strip().lower().split()) == cleaned_name
            ),
            None,
        )
        if matching_guest is None:
            return {
                "found": False,
                "event_name": None,
                "guest_name": None,
                "table_name": None,
                "area_name": None,
                "message": "No matching seat assignment found. Please verify spelling at the welcome desk.",
            }

        table_id = latest_valid.guest_assignments.get(matching_guest.id)
        if not table_id or not event.venue:
            return {
                "found": False,
                "event_name": None,
                "guest_name": None,
                "table_name": None,
                "area_name": None,
                "message": "Seat assignment pending. Please check with the welcome desk.",
            }

        table = event.venue.get_table(table_id)
        area = event.venue.get_area(table.area_id) if table else None
        return {
            "found": True,
            "event_name": event.name,
            "guest_name": matching_guest.full_name,
            "table_name": table.name if table else None,
            "area_name": area.name if area else None,
            "message": "Welcome to the celebration!",
        }