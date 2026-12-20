from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field

from app.core.auth import AuthenticatedOrganiser, get_current_organiser
from app.domain.event import Event
from app.repositories.factory import get_repository
from app.schemas.events import (
    CreateEventRequest,
    CreateRuleRequest,
    CsvImportRequest,
    EventListResponse,
    HouseholdsResponse,
    RulesResponse,
    UpdateHouseholdRequest,
    UpdateVenueRequest,
    UpsertHouseholdsRequest,
)
from app.services.event_service import EventService

router = APIRouter(prefix="/events", tags=["Events & Setup"])


def get_event_service() -> EventService:
    return EventService(get_repository())


class PublicLookupRevisionRequest(BaseModel):
    expected_revision: int = Field(..., ge=1)


class PublicLookupStatusResponse(BaseModel):
    event_id: str
    revision: int
    public_lookup_enabled: bool
    lookup_token: str | None = None


class DeleteEventResponse(BaseModel):
    deleted: bool
    event_id: str
    message: str


@router.post(
    "",
    response_model=Event,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new wedding event (owned by authenticated organiser)",
)
def create_event(
    payload: CreateEventRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> Event:
    return service.create_event(payload, organiser=organiser)


@router.get(
    "",
    response_model=EventListResponse,
    summary="List events owned by the authenticated organiser (paginated)",
)
def list_events(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> EventListResponse:
    return service.list_events(organiser=organiser, limit=limit, offset=offset)


@router.get(
    "/{event_id}",
    response_model=Event,
    summary="Get full event details by ID (owner only)",
)
def get_event(
    event_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> Event:
    return service.get_event(event_id, organiser=organiser)


@router.delete(
    "/{event_id}",
    response_model=DeleteEventResponse,
    summary="Delete an event and all associated guests, rules, plans, and public tokens (owner only)",
)
def delete_event(
    event_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> DeleteEventResponse:
    result = service.delete_event(event_id, organiser=organiser)
    return DeleteEventResponse(**result)


@router.put(
    "/{event_id}/venue",
    response_model=Event,
    summary="Configure or replace venue areas and tables (owner only)",
)
def update_venue(
    event_id: str,
    payload: UpdateVenueRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> Event:
    return service.update_venue(event_id, payload, organiser=organiser)


@router.post(
    "/{event_id}/households",
    response_model=HouseholdsResponse,
    summary="Add or update explicit households and guests (owner only)",
)
def upsert_households(
    event_id: str,
    payload: UpsertHouseholdsRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> HouseholdsResponse:
    event = service.add_households_and_guests(event_id, payload, organiser=organiser)
    return HouseholdsResponse(
        event_id=event.id,
        revision=event.revision,
        households=event.households,
        guests=event.guests,
    )


@router.post(
    "/{event_id}/households/import-csv",
    response_model=HouseholdsResponse,
    summary="Bulk import guests and households from CSV text (owner only)",
)
def import_households_csv(
    event_id: str,
    payload: CsvImportRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> HouseholdsResponse:
    event = service.import_guests_csv(event_id, payload, organiser=organiser)
    return HouseholdsResponse(
        event_id=event.id,
        revision=event.revision,
        households=event.households,
        guests=event.guests,
    )


@router.get(
    "/{event_id}/households",
    response_model=HouseholdsResponse,
    summary="List all households and guests for an event (owner only)",
)
def list_households(
    event_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> HouseholdsResponse:
    event = service.get_event(event_id, organiser=organiser)
    return HouseholdsResponse(
        event_id=event.id,
        revision=event.revision,
        households=event.households,
        guests=event.guests,
    )


@router.patch(
    "/{event_id}/households/{household_id}",
    response_model=HouseholdsResponse,
    summary="Update a household or its guests (owner only)",
)
def patch_household(
    event_id: str,
    household_id: str,
    payload: UpdateHouseholdRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> HouseholdsResponse:
    event = service.update_household(
        event_id, household_id, payload, organiser=organiser
    )
    return HouseholdsResponse(
        event_id=event.id,
        revision=event.revision,
        households=event.households,
        guests=event.guests,
    )


@router.delete(
    "/{event_id}/guests/{guest_id}",
    response_model=HouseholdsResponse,
    summary="Remove a guest from the event (owner only, requires expected_revision)",
)
def delete_guest(
    event_id: str,
    guest_id: str,
    expected_revision: int = Query(..., ge=1),
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> HouseholdsResponse:
    event = service.delete_guest(
        event_id, guest_id, expected_revision, organiser=organiser
    )
    return HouseholdsResponse(
        event_id=event.id,
        revision=event.revision,
        households=event.households,
        guests=event.guests,
    )


@router.post(
    "/{event_id}/rules",
    response_model=RulesResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a seating rule (owner only)",
)
def create_rule(
    event_id: str,
    payload: CreateRuleRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> RulesResponse:
    event = service.add_rule(event_id, payload, organiser=organiser)
    return RulesResponse(
        event_id=event.id,
        revision=event.revision,
        rules=event.rules,
    )


@router.get(
    "/{event_id}/rules",
    response_model=RulesResponse,
    summary="List seating rules for an event (owner only)",
)
def list_rules(
    event_id: str,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> RulesResponse:
    event = service.get_event(event_id, organiser=organiser)
    return RulesResponse(
        event_id=event.id,
        revision=event.revision,
        rules=event.rules,
    )


@router.patch(
    "/{event_id}/rules/{rule_id}",
    response_model=RulesResponse,
    summary="Update or toggle a seating rule (owner only)",
)
def update_rule(
    event_id: str,
    rule_id: str,
    payload: CreateRuleRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> RulesResponse:
    event = service.update_rule(event_id, rule_id, payload, organiser=organiser)
    return RulesResponse(
        event_id=event.id,
        revision=event.revision,
        rules=event.rules,
    )


@router.delete(
    "/{event_id}/rules/{rule_id}",
    response_model=RulesResponse,
    summary="Delete a seating rule (owner only, requires expected_revision)",
)
def delete_rule(
    event_id: str,
    rule_id: str,
    expected_revision: int = Query(..., ge=1),
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> RulesResponse:
    event = service.delete_rule(
        event_id, rule_id, expected_revision, organiser=organiser
    )
    return RulesResponse(
        event_id=event.id,
        revision=event.revision,
        rules=event.rules,
    )


@router.post(
    "/{event_id}/public-lookup/enable",
    response_model=PublicLookupStatusResponse,
    summary="Generate or rotate a revocable public Find-My-Table token (owner only)",
)
def enable_public_lookup(
    event_id: str,
    payload: PublicLookupRevisionRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> PublicLookupStatusResponse:
    updated, raw_token = service.enable_public_lookup(
        event_id, payload.expected_revision, organiser=organiser
    )
    return PublicLookupStatusResponse(
        event_id=updated.id,
        revision=updated.revision,
        public_lookup_enabled=updated.public_lookup_enabled,
        lookup_token=raw_token,
    )


@router.post(
    "/{event_id}/public-lookup/revoke",
    response_model=PublicLookupStatusResponse,
    summary="Immediately revoke the public Find-My-Table token (owner only)",
)
def revoke_public_lookup(
    event_id: str,
    payload: PublicLookupRevisionRequest,
    organiser: AuthenticatedOrganiser = Depends(get_current_organiser),
    service: EventService = Depends(get_event_service),
) -> PublicLookupStatusResponse:
    updated = service.revoke_public_lookup(
        event_id, payload.expected_revision, organiser=organiser
    )
    return PublicLookupStatusResponse(
        event_id=updated.id,
        revision=updated.revision,
        public_lookup_enabled=updated.public_lookup_enabled,
        lookup_token=None,
    )