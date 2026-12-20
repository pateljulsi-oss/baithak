from abc import ABC, abstractmethod

from app.domain.event import Event, SolveJob
from app.domain.guest import Guest, Household
from app.domain.plan import SeatingPlan
from app.domain.rule import SeatingRule
from app.domain.venue import Venue


class RepositoryError(Exception):
    """Base exception for persistence errors."""


class NotFoundError(RepositoryError):
    """Raised when an event, household, rule, plan, or job does not exist."""


class RevisionConflictError(RepositoryError):
    """Raised when expected_revision does not match the current event revision."""


class DuplicateEntityError(RepositoryError):
    """Raised when trying to create an entity whose ID already exists."""


class ImmutableRecordError(RepositoryError):
    """Raised when attempting to overwrite an immutable plan version."""


class ImportFailedError(RepositoryError):
    """Raised when a staged multi-batch import fails and is rolled back."""


class EventRepository(ABC):
    """Repository interface implemented by both local in-memory and AWS DynamoDB stores."""

    @abstractmethod
    def create_event(self, event: Event) -> Event: ...

    @abstractmethod
    def get_event(self, event_id: str) -> Event: ...

    @abstractmethod
    def delete_event(self, event_id: str) -> None: ...

    @abstractmethod
    def list_events(self, limit: int = 50, offset: int = 0) -> list[Event]: ...

    @abstractmethod
    def list_events_by_owner(
        self, owner_sub: str, limit: int = 50, offset: int = 0
    ) -> list[Event]: ...

    @abstractmethod
    def save_venue(self, event_id: str, venue: Venue, expected_revision: int) -> Event: ...

    @abstractmethod
    def upsert_households_and_guests(
        self,
        event_id: str,
        households: list[Household],
        guests: list[Guest],
        expected_revision: int,
        import_id: str | None = None,
    ) -> Event: ...

    @abstractmethod
    def update_household_and_guests(
        self,
        event_id: str,
        household: Household,
        updated_guests: list[Guest],
        expected_revision: int,
    ) -> Event: ...

    @abstractmethod
    def delete_guest(
        self, event_id: str, guest_id: str, expected_revision: int
    ) -> Event: ...

    @abstractmethod
    def add_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event: ...

    @abstractmethod
    def update_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event: ...

    @abstractmethod
    def delete_rule(
        self, event_id: str, rule_id: str, expected_revision: int
    ) -> Event: ...

    @abstractmethod
    def set_public_lookup(
        self,
        event_id: str,
        token_hash: str | None,
        enabled: bool,
        expected_revision: int,
    ) -> Event: ...

    @abstractmethod
    def resolve_public_lookup_event(self, token_hash: str) -> Event: ...

    @abstractmethod
    def save_plan(
        self, event_id: str, plan: SeatingPlan, expected_revision: int | None = None
    ) -> SeatingPlan: ...

    @abstractmethod
    def list_plans(self, event_id: str) -> list[SeatingPlan]: ...

    @abstractmethod
    def get_plan(self, plan_id: str) -> SeatingPlan: ...

    @abstractmethod
    def get_plan_by_version(self, event_id: str, version: int) -> SeatingPlan: ...

    @abstractmethod
    def save_job(self, job: SolveJob) -> SolveJob: ...

    @abstractmethod
    def get_job(self, job_id: str) -> SolveJob: ...

    @abstractmethod
    def save_candidate_plan(
        self, job_id: str, seed: int, plan: SeatingPlan
    ) -> None: ...

    @abstractmethod
    def get_candidate_plan(
        self, event_id: str, job_id: str, seed: int
    ) -> SeatingPlan: ...

    @abstractmethod
    def delete_candidate_plans(self, event_id: str, job_id: str) -> None: ...

    @abstractmethod
    def clear(self) -> None: ...