import copy
import threading
from datetime import datetime, timezone

from app.domain.event import Event, SolveJob
from app.domain.guest import Guest, Household
from app.domain.plan import SeatingPlan
from app.domain.rule import SeatingRule
from app.domain.venue import Venue
from app.repositories.base import (
    DuplicateEntityError,
    EventRepository,
    ImmutableRecordError,
    NotFoundError,
    RevisionConflictError,
)


class InMemoryEventRepository(EventRepository):
    """Thread-safe local repository using staged deep copies for atomic rollback."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._events: dict[str, Event] = {}
        self._plans_by_id: dict[str, SeatingPlan] = {}
        self._plan_ids_by_event: dict[str, list[str]] = {}
        self._jobs: dict[str, SolveJob] = {}
        self._candidate_plans: dict[tuple[str, int], SeatingPlan] = {}
        self._committed_imports: set[tuple[str, str]] = set()
        self._public_lookup_index: dict[str, str] = {}

    def _require_event_for_revision(self, event_id: str, expected_revision: int) -> Event:
        current = self._events.get(event_id)
        if current is None:
            raise NotFoundError(f"Event '{event_id}' was not found.")
        if current.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                f"but current revision is {current.revision}."
            )
        return copy.deepcopy(current)

    def _commit_staged_event(self, staged: Event) -> Event:
        staged.revision += 1
        staged.updated_at = datetime.now(timezone.utc)
        validated = Event.model_validate(staged.model_dump())
        self._events[validated.id] = validated
        return copy.deepcopy(validated)

    def create_event(self, event: Event) -> Event:
        with self._lock:
            if event.id in self._events:
                raise DuplicateEntityError(f"Event '{event.id}' already exists.")
            stored = Event.model_validate(copy.deepcopy(event).model_dump())
            self._events[stored.id] = stored
            self._plan_ids_by_event[stored.id] = []
            return copy.deepcopy(stored)

    def get_event(self, event_id: str) -> Event:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                raise NotFoundError(f"Event '{event_id}' was not found.")
            return copy.deepcopy(event)

    def delete_event(self, event_id: str) -> None:
        with self._lock:
            event = self._events.pop(event_id, None)
            if event is None:
                raise NotFoundError(f"Event '{event_id}' was not found.")

            if event.public_lookup_token_hash:
                self._public_lookup_index.pop(event.public_lookup_token_hash, None)
            for token_hash, mapped_eid in list(self._public_lookup_index.items()):
                if mapped_eid == event_id:
                    del self._public_lookup_index[token_hash]

            for pid in self._plan_ids_by_event.pop(event_id, []):
                self._plans_by_id.pop(pid, None)

            for jid, job in list(self._jobs.items()):
                if job.event_id == event_id:
                    del self._jobs[jid]

            for key, cand in list(self._candidate_plans.items()):
                if cand.event_id == event_id:
                    del self._candidate_plans[key]

            for key in [k for k in self._committed_imports if k[0] == event_id]:
                self._committed_imports.discard(key)

    def list_events(self, limit: int = 50, offset: int = 0) -> list[Event]:
        with self._lock:
            ordered = sorted(
                self._events.values(),
                key=lambda e: e.created_at,
                reverse=True,
            )
            return [copy.deepcopy(e) for e in ordered[offset : offset + limit]]

    def list_events_by_owner(
        self, owner_sub: str, limit: int = 50, offset: int = 0
    ) -> list[Event]:
        with self._lock:
            owned = [
                e for e in self._events.values() if owner_sub and e.owner_sub == owner_sub
            ]
            owned.sort(key=lambda e: e.created_at, reverse=True)
            return [copy.deepcopy(e) for e in owned[offset : offset + limit]]

    def save_venue(self, event_id: str, venue: Venue, expected_revision: int) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            staged.venue = copy.deepcopy(venue)
            return self._commit_staged_event(staged)

    def upsert_households_and_guests(
        self,
        event_id: str,
        households: list[Household],
        guests: list[Guest],
        expected_revision: int,
        import_id: str | None = None,
    ) -> Event:
        with self._lock:
            if import_id and (event_id, import_id) in self._committed_imports:
                return self.get_event(event_id)

            staged = self._require_event_for_revision(event_id, expected_revision)

            hh_map = {h.id: h for h in staged.households}
            for hh in households:
                hh_map[hh.id] = copy.deepcopy(hh)
            staged.households = list(hh_map.values())

            guest_map = {g.id: g for g in staged.guests}
            for g in guests:
                guest_map[g.id] = copy.deepcopy(g)
            staged.guests = list(guest_map.values())

            committed = self._commit_staged_event(staged)
            if import_id:
                self._committed_imports.add((event_id, import_id))
            return committed

    def update_household_and_guests(
        self,
        event_id: str,
        household: Household,
        updated_guests: list[Guest],
        expected_revision: int,
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)

            hh_idx = next(
                (i for i, h in enumerate(staged.households) if h.id == household.id),
                None,
            )
            if hh_idx is None:
                raise NotFoundError(
                    f"Household '{household.id}' not found in event '{event_id}'."
                )
            staged.households[hh_idx] = copy.deepcopy(household)

            guest_map = {g.id: g for g in staged.guests}
            for g in updated_guests:
                guest_map[g.id] = copy.deepcopy(g)
            staged.guests = list(guest_map.values())

            return self._commit_staged_event(staged)

    def delete_guest(
        self, event_id: str, guest_id: str, expected_revision: int
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            if not any(g.id == guest_id for g in staged.guests):
                raise NotFoundError(
                    f"Guest '{guest_id}' not found in event '{event_id}'."
                )
            staged.guests = [g for g in staged.guests if g.id != guest_id]
            next_households: list[Household] = []
            for hh in staged.households:
                hh.guest_ids = [gid for gid in hh.guest_ids if gid != guest_id]
                if hh.guest_ids:
                    next_households.append(hh)
            staged.households = next_households
            for r in staged.rules:
                r.guest_ids = [gid for gid in r.guest_ids if gid != guest_id]
            return self._commit_staged_event(staged)

    def add_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            if any(r.id == rule.id for r in staged.rules):
                raise DuplicateEntityError(f"Rule '{rule.id}' already exists.")
            staged.rules.append(copy.deepcopy(rule))
            return self._commit_staged_event(staged)

    def update_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            idx = next((i for i, r in enumerate(staged.rules) if r.id == rule.id), None)
            if idx is None:
                raise NotFoundError(
                    f"Rule '{rule.id}' not found in event '{event_id}'."
                )
            staged.rules[idx] = copy.deepcopy(rule)
            return self._commit_staged_event(staged)

    def delete_rule(
        self, event_id: str, rule_id: str, expected_revision: int
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            remaining = [r for r in staged.rules if r.id != rule_id]
            if len(remaining) == len(staged.rules):
                raise NotFoundError(f"Rule '{rule_id}' not found in event '{event_id}'.")
            staged.rules = remaining
            return self._commit_staged_event(staged)

    def set_public_lookup(
        self,
        event_id: str,
        token_hash: str | None,
        enabled: bool,
        expected_revision: int,
    ) -> Event:
        with self._lock:
            staged = self._require_event_for_revision(event_id, expected_revision)
            old_hash = staged.public_lookup_token_hash
            if old_hash and old_hash in self._public_lookup_index:
                del self._public_lookup_index[old_hash]

            if enabled and token_hash:
                staged.public_lookup_enabled = True
                staged.public_lookup_token_hash = token_hash
                self._public_lookup_index[token_hash] = event_id
            else:
                staged.public_lookup_enabled = False
                staged.public_lookup_token_hash = None

            return self._commit_staged_event(staged)

    def resolve_public_lookup_event(self, token_hash: str) -> Event:
        with self._lock:
            event_id = self._public_lookup_index.get(token_hash)
            if not event_id:
                raise NotFoundError("Public lookup link is invalid or has been revoked.")
            event = self._events.get(event_id)
            if (
                event is None
                or not event.public_lookup_enabled
                or event.public_lookup_token_hash != token_hash
            ):
                raise NotFoundError("Public lookup link is invalid or has been revoked.")
            return copy.deepcopy(event)

    def save_plan(
        self, event_id: str, plan: SeatingPlan, expected_revision: int | None = None
    ) -> SeatingPlan:
        with self._lock:
            current = self._events.get(event_id)
            if current is None:
                raise NotFoundError(f"Event '{event_id}' was not found.")
            if expected_revision is not None and current.revision != expected_revision:
                raise RevisionConflictError(
                    f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                    f"but current revision is {current.revision}."
                )

            if plan.plan_id in self._plans_by_id:
                raise ImmutableRecordError(
                    f"Plan '{plan.plan_id}' already exists and cannot be overwritten."
                )

            existing_ids = self._plan_ids_by_event.get(event_id, [])
            for pid in existing_ids:
                if self._plans_by_id[pid].version == plan.version:
                    raise ImmutableRecordError(
                        f"Plan version v{plan.version} for event '{event_id}' is immutable and already exists."
                    )

            stored_plan = SeatingPlan.model_validate(copy.deepcopy(plan).model_dump())
            staged_event = copy.deepcopy(current)
            staged_event.latest_plan_version = max(
                staged_event.latest_plan_version, stored_plan.version
            )
            staged_event.revision += 1
            staged_event.updated_at = datetime.now(timezone.utc)

            self._plans_by_id[stored_plan.plan_id] = stored_plan
            self._plan_ids_by_event.setdefault(event_id, []).append(stored_plan.plan_id)
            self._events[event_id] = staged_event

            return copy.deepcopy(stored_plan)

    def list_plans(self, event_id: str) -> list[SeatingPlan]:
        with self._lock:
            if event_id not in self._events:
                raise NotFoundError(f"Event '{event_id}' was not found.")
            plan_ids = self._plan_ids_by_event.get(event_id, [])
            plans = [self._plans_by_id[pid] for pid in plan_ids]
            plans.sort(key=lambda p: p.version, reverse=True)
            return [copy.deepcopy(p) for p in plans]

    def get_plan(self, plan_id: str) -> SeatingPlan:
        with self._lock:
            plan = self._plans_by_id.get(plan_id)
            if plan is None:
                raise NotFoundError(f"Plan '{plan_id}' was not found.")
            return copy.deepcopy(plan)

    def get_plan_by_version(self, event_id: str, version: int) -> SeatingPlan:
        with self._lock:
            if event_id not in self._events:
                raise NotFoundError(f"Event '{event_id}' was not found.")
            for pid in self._plan_ids_by_event.get(event_id, []):
                plan = self._plans_by_id[pid]
                if plan.version == version:
                    return copy.deepcopy(plan)
            raise NotFoundError(
                f"Plan version v{version} not found for event '{event_id}'."
            )

    def save_job(self, job: SolveJob) -> SolveJob:
        with self._lock:
            stored = SolveJob.model_validate(copy.deepcopy(job).model_dump())
            self._jobs[stored.job_id] = stored
            return copy.deepcopy(stored)

    def get_job(self, job_id: str) -> SolveJob:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                raise NotFoundError(f"Job '{job_id}' was not found.")
            return copy.deepcopy(job)

    def save_candidate_plan(self, job_id: str, seed: int, plan: SeatingPlan) -> None:
        with self._lock:
            stored = SeatingPlan.model_validate(copy.deepcopy(plan).model_dump())
            self._candidate_plans[(job_id, seed)] = stored

    def get_candidate_plan(
        self, event_id: str, job_id: str, seed: int
    ) -> SeatingPlan:
        with self._lock:
            plan = self._candidate_plans.get((job_id, seed))
            if plan is None or plan.event_id != event_id:
                raise NotFoundError(
                    f"Candidate plan for job '{job_id}' (seed={seed}) was not found."
                )
            return copy.deepcopy(plan)

    def delete_candidate_plans(self, event_id: str, job_id: str) -> None:
        with self._lock:
            for key, cand in list(self._candidate_plans.items()):
                if key[0] == job_id and cand.event_id == event_id:
                    del self._candidate_plans[key]

    def clear(self) -> None:
        with self._lock:
            self._events.clear()
            self._plans_by_id.clear()
            self._plan_ids_by_event.clear()
            self._jobs.clear()
            self._candidate_plans.clear()
            self._committed_imports.clear()
            self._public_lookup_index.clear()