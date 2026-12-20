import copy
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from app.domain.event import Event, SolveJob
from app.domain.guest import Guest, Household
from app.domain.plan import SeatingPlan
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.repositories.base import (
    DuplicateEntityError,
    EventRepository,
    ImmutableRecordError,
    ImportFailedError,
    NotFoundError,
    RevisionConflictError,
)


def _to_dynamo(value: Any) -> Any:
    """Recursively convert Python floats to Decimal for boto3 DynamoDB compatibility."""
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    """Recursively convert DynamoDB Decimal values back to int/float."""
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


class DynamoDBEventRepository(EventRepository):
    """Single-table DynamoDB implementation with atomic transactions & staged bulk imports."""

    def __init__(
        self,
        table_name: str,
        region_name: str | None = None,
        endpoint_url: str | None = None,
    ) -> None:
        self._table_name = table_name
        self._endpoint_url = endpoint_url
        kwargs: dict[str, Any] = {}
        if region_name:
            kwargs["region_name"] = region_name
        if endpoint_url:
            kwargs["endpoint_url"] = endpoint_url
            kwargs["region_name"] = region_name or "ap-south-1"
            kwargs["aws_access_key_id"] = "localdev123"
            kwargs["aws_secret_access_key"] = "localdevsecret123"
        self._resource = boto3.resource("dynamodb", **kwargs)
        self._client = boto3.client("dynamodb", **kwargs)
        self._table = self._resource.Table(table_name)
        self._serializer = TypeSerializer()
        self._deserializer = TypeDeserializer()

        if endpoint_url:
            self.ensure_table_exists()

    def ensure_table_exists(self) -> None:
        """Create the single-table PK/SK schema if missing (for local DynamoDB only)."""
        try:
            self._client.describe_table(TableName=self._table_name)
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code != "ResourceNotFoundException":
                raise
            self._client.create_table(
                TableName=self._table_name,
                KeySchema=[
                    {"AttributeName": "PK", "KeyType": "HASH"},
                    {"AttributeName": "SK", "KeyType": "RANGE"},
                ],
                AttributeDefinitions=[
                    {"AttributeName": "PK", "AttributeType": "S"},
                    {"AttributeName": "SK", "AttributeType": "S"},
                ],
                BillingMode="PAY_PER_REQUEST",
            )

    @staticmethod
    def _evt_pk(event_id: str) -> str:
        return f"EVT#{event_id}"

    @staticmethod
    def _plan_sk(version: int) -> str:
        return f"PLAN#{version:06d}"

    @staticmethod
    def _cand_sk(job_id: str, seed: int) -> str:
        return f"CAND#{job_id}#{seed}"

    def _serialize_item(self, item: dict[str, Any]) -> dict[str, Any]:
        clean = _to_dynamo(item)
        return {k: self._serializer.serialize(v) for k, v in clean.items()}

    def _query_event_items(self, event_id: str) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {
            "KeyConditionExpression": Key("PK").eq(self._evt_pk(event_id))
        }
        while True:
            resp = self._table.query(**kwargs)
            items.extend(_from_dynamo(i) for i in resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
            kwargs["ExclusiveStartKey"] = last_key
        return items

    def _run_atomic_transaction(self, transact_items: list[dict[str, Any]]) -> None:
        try:
            self._client.transact_write_items(TransactItems=transact_items)
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code == "TransactionCanceledException":
                reasons = str(exc.response.get("CancellationReasons", []))
                if "ConditionalCheckFailed" in reasons:
                    raise RevisionConflictError(
                        "Optimistic revision check or immutability check failed in DynamoDB."
                    ) from exc
            raise

    def _batch_write_items(self, items: list[dict[str, Any]]) -> None:
        """Write plain DynamoDB dict items in idempotent chunks of 25."""
        for start in range(0, len(items), 25):
            chunk = items[start : start + 25]
            for item in chunk:
                self._table.put_item(Item=_to_dynamo(item))

    def _rollback_staged_import(
        self, event_id: str, import_id: str, staged_sks: list[str]
    ) -> None:
        """Best-effort cleanup of staged items and mark import state as ROLLED_BACK."""
        for sk in staged_sks:
            try:
                self._table.delete_item(Key={"PK": self._evt_pk(event_id), "SK": sk})
            except Exception:
                pass
        try:
            self._table.put_item(
                Item=_to_dynamo(
                    {
                        "PK": self._evt_pk(event_id),
                        "SK": f"IMPORT#{import_id}",
                        "import_id": import_id,
                        "status": "ROLLED_BACK",
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }
                )
            )
        except Exception:
            pass

    def create_event(self, event: Event) -> Event:
        stored = Event.model_validate(copy.deepcopy(event).model_dump())
        meta_item = {
            "PK": self._evt_pk(stored.id),
            "SK": "META",
            "id": stored.id,
            "owner_sub": stored.owner_sub,
            "name": stored.name,
            "event_date": stored.event_date,
            "city": stored.city,
            "couple_names": stored.couple_names,
            "revision": stored.revision,
            "created_at": stored.created_at.isoformat(),
            "updated_at": stored.updated_at.isoformat(),
            "latest_plan_version": stored.latest_plan_version,
            "public_lookup_enabled": stored.public_lookup_enabled,
            "public_lookup_token_hash": stored.public_lookup_token_hash,
            "committed_hh_batches": [],
            "active_tbl_batch": None,
            "venue_meta": (
                {
                    "name": stored.venue.name,
                    "location": stored.venue.location,
                    "total_capacity": stored.venue.total_capacity,
                    "ceremony_type": stored.venue.ceremony_type,
                    "notes": stored.venue.notes,
                    "areas": [a.model_dump(mode="json") for a in stored.venue.areas],
                    "zone_grid": {k: v.value for k, v in stored.venue.zone_grid.items()},
                }
                if stored.venue
                else None
            ),
        }
        index_item = {
            "PK": "EVENTS_INDEX",
            "SK": self._evt_pk(stored.id),
            "event_id": stored.id,
            "owner_sub": stored.owner_sub,
            "name": stored.name,
            "created_at": stored.created_at.isoformat(),
        }
        tx_items: list[dict[str, Any]] = [
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(meta_item),
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            },
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(index_item),
                }
            },
        ]
        if stored.owner_sub:
            owner_index = {
                "PK": f"OWNER#{stored.owner_sub}",
                "SK": self._evt_pk(stored.id),
                "event_id": stored.id,
                "name": stored.name,
                "created_at": stored.created_at.isoformat(),
            }
            tx_items.append(
                {
                    "Put": {
                        "TableName": self._table_name,
                        "Item": self._serialize_item(owner_index),
                    }
                }
            )
        try:
            self._client.transact_write_items(TransactItems=tx_items)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
                raise DuplicateEntityError(f"Event '{stored.id}' already exists.") from exc
            raise
        return stored

    def get_event(self, event_id: str) -> Event:
        items = self._query_event_items(event_id)
        if not items:
            raise NotFoundError(f"Event '{event_id}' was not found.")

        meta = next((i for i in items if i["SK"] == "META"), None)
        if meta is None:
            raise NotFoundError(f"Event '{event_id}' metadata was not found.")

        committed_hh_batches: set[str] = set(meta.get("committed_hh_batches", []))
        active_tbl_batch: str | None = meta.get("active_tbl_batch")

        direct_tables: list[SeatingTable] = []
        batch_tables: list[SeatingTable] = []
        hh_records_by_id: dict[str, tuple[int, dict[str, Any]]] = {}
        rules: list[SeatingRule] = []

        for item in items:
            sk = str(item["SK"])
            if sk.startswith("TBL#"):
                direct_tables.append(SeatingTable.model_validate(item["data"]))
            elif active_tbl_batch and sk.startswith(f"BATCH#{active_tbl_batch}#TBL#"):
                batch_tables.append(SeatingTable.model_validate(item["data"]))
            elif sk.startswith("HH#"):
                hh_id = sk[3:]
                seq = int(item.get("revision_seq", 0))
                prev = hh_records_by_id.get(hh_id)
                if prev is None or seq >= prev[0]:
                    hh_records_by_id[hh_id] = (seq, item)
            elif sk.startswith("BATCH#") and "#HH#" in sk:
                parts = sk.split("#", 3)
                if len(parts) == 4 and parts[1] in committed_hh_batches:
                    hh_id = parts[3]
                    seq = int(item.get("revision_seq", 0))
                    prev = hh_records_by_id.get(hh_id)
                    if prev is None or seq >= prev[0]:
                        hh_records_by_id[hh_id] = (seq, item)
            elif sk.startswith("RULE#"):
                rules.append(SeatingRule.model_validate(item["data"]))

        households: list[Household] = []
        guests: list[Guest] = []
        for _seq, item in hh_records_by_id.values():
            if item.get("deleted"):
                continue
            hh = Household.model_validate(item["household"])
            hh_guests = [Guest.model_validate(g) for g in item.get("guests", [])]
            if hh.guest_ids or hh_guests:
                households.append(hh)
                guests.extend(hh_guests)

        tables = batch_tables if active_tbl_batch else direct_tables

        venue: Venue | None = None
        if meta.get("venue_meta"):
            vm = meta["venue_meta"]
            venue = Venue(
                name=vm["name"],
                location=vm.get("location", ""),
                total_capacity=vm.get("total_capacity", 0),
                ceremony_type=vm.get("ceremony_type", "Heritage Courtyard Banquet"),
                notes=vm.get("notes", ""),
                areas=[SeatingArea.model_validate(a) for a in vm.get("areas", [])],
                tables=tables,
                zone_grid=vm.get("zone_grid", {}),
            )

        return Event(
            id=meta["id"],
            owner_sub=meta.get("owner_sub", ""),
            name=meta["name"],
            event_date=meta.get("event_date", ""),
            city=meta.get("city", ""),
            couple_names=meta.get("couple_names", ""),
            revision=int(meta["revision"]),
            created_at=datetime.fromisoformat(meta["created_at"]),
            updated_at=datetime.fromisoformat(meta["updated_at"]),
            venue=venue,
            households=households,
            guests=guests,
            rules=rules,
            latest_plan_version=int(meta.get("latest_plan_version", 0)),
            public_lookup_enabled=bool(meta.get("public_lookup_enabled", False)),
            public_lookup_token_hash=meta.get("public_lookup_token_hash"),
        )

    def delete_event(self, event_id: str) -> None:
        """
        Delete an event and every associated DynamoDB item and index pointer safely.

        Order of operations guarantees retryability under partial failures:
        1. Immediately revoke public lookup token and remove event discovery indexes.
        2. Delete all child records (tables, households, batches, imports, rules, plans, jobs,
           and candidate plans) along with their secondary lookup records (`PLAN#<pid>`, `JOB#<jid>`).
        3. Delete `SK == "META"` last so any interrupted delete remains retryable by the owner.
        """
        items = self._query_event_items(event_id)
        if not items:
            raise NotFoundError(f"Event '{event_id}' was not found.")
        meta = next((i for i in items if i["SK"] == "META"), None)
        if meta is None:
            raise NotFoundError(f"Event '{event_id}' metadata was not found.")

        owner_sub = str(meta.get("owner_sub", "") or "")
        token_hash = meta.get("public_lookup_token_hash")

        if token_hash:
            self._table.delete_item(Key={"PK": f"PUB#{token_hash}", "SK": "META"})
        self._table.delete_item(Key={"PK": "EVENTS_INDEX", "SK": self._evt_pk(event_id)})
        if owner_sub:
            self._table.delete_item(
                Key={"PK": f"OWNER#{owner_sub}", "SK": self._evt_pk(event_id)}
            )

        child_items = [i for i in items if str(i["SK"]) != "META"]
        for item in child_items:
            sk = str(item["SK"])
            if sk.startswith("PLAN#") and isinstance(item.get("data"), dict):
                pid = item["data"].get("plan_id")
                if pid:
                    self._table.delete_item(Key={"PK": f"PLAN#{pid}", "SK": "META"})
            elif sk.startswith("JOB#") and isinstance(item.get("data"), dict):
                jid = item["data"].get("job_id")
                if jid:
                    self._table.delete_item(Key={"PK": f"JOB#{jid}", "SK": "META"})
            self._table.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})

        self._table.delete_item(Key={"PK": meta["PK"], "SK": "META"})

    def list_events(self, limit: int = 50, offset: int = 0) -> list[Event]:
        resp = self._table.query(KeyConditionExpression=Key("PK").eq("EVENTS_INDEX"))
        entries = sorted(
            resp.get("Items", []),
            key=lambda x: x.get("created_at", ""),
            reverse=True,
        )
        sliced = entries[offset : offset + limit]
        return [self.get_event(entry["event_id"]) for entry in sliced]

    def list_events_by_owner(
        self, owner_sub: str, limit: int = 50, offset: int = 0
    ) -> list[Event]:
        if not owner_sub:
            return []
        resp = self._table.query(
            KeyConditionExpression=Key("PK").eq(f"OWNER#{owner_sub}")
        )
        entries = sorted(
            resp.get("Items", []),
            key=lambda x: x.get("created_at", ""),
            reverse=True,
        )
        sliced = entries[offset : offset + limit]
        return [self.get_event(entry["event_id"]) for entry in sliced]

    def _bump_meta_revision(
        self,
        event_id: str,
        expected_revision: int,
        extra_updates: dict[str, Any] | None = None,
        append_hh_batch: str | None = None,
    ) -> dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        set_parts = ["revision = :new_rev", "updated_at = :now"]
        remove_parts: list[str] = []
        expr_values: dict[str, Any] = {
            ":expected": expected_revision,
            ":new_rev": expected_revision + 1,
            ":now": now_iso,
        }
        if extra_updates:
            for idx, (k, v) in enumerate(extra_updates.items()):
                if v is None:
                    remove_parts.append(k)
                else:
                    placeholder = f":v{idx}"
                    set_parts.append(f"{k} = {placeholder}")
                    expr_values[placeholder] = _to_dynamo(v)
        if append_hh_batch is not None:
            set_parts.append(
                "committed_hh_batches = list_append(if_not_exists(committed_hh_batches, :empty_list), :new_batch)"
            )
            expr_values[":empty_list"] = []
            expr_values[":new_batch"] = [append_hh_batch]

        update_expr = "SET " + ", ".join(set_parts)
        if remove_parts:
            update_expr += " REMOVE " + ", ".join(remove_parts)

        return {
            "Update": {
                "TableName": self._table_name,
                "Key": self._serialize_item({"PK": self._evt_pk(event_id), "SK": "META"}),
                "UpdateExpression": update_expr,
                "ConditionExpression": "revision = :expected",
                "ExpressionAttributeValues": self._serialize_item(expr_values),
            }
        }

    def save_venue(self, event_id: str, venue: Venue, expected_revision: int) -> Event:
        current = self.get_event(event_id)
        if current.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                f"current revision is {current.revision}."
            )

        venue_meta = {
            "name": venue.name,
            "location": venue.location,
            "total_capacity": venue.total_capacity,
            "ceremony_type": venue.ceremony_type,
            "notes": venue.notes,
            "areas": [a.model_dump(mode="json") for a in venue.areas],
            "zone_grid": {k: v.value for k, v in venue.zone_grid.items()},
        }

        if len(venue.tables) <= 90:
            old_table_ids = {t.id for t in (current.venue.tables if current.venue else [])}
            new_table_ids = {t.id for t in venue.tables}
            removed_ids = old_table_ids - new_table_ids

            tx_items: list[dict[str, Any]] = [
                self._bump_meta_revision(
                    event_id,
                    expected_revision,
                    {"venue_meta": venue_meta, "active_tbl_batch": None},
                )
            ]
            for tid in removed_ids:
                tx_items.append(
                    {
                        "Delete": {
                            "TableName": self._table_name,
                            "Key": self._serialize_item(
                                {"PK": self._evt_pk(event_id), "SK": f"TBL#{tid}"}
                            ),
                        }
                    }
                )
            for tbl in venue.tables:
                tx_items.append(
                    {
                        "Put": {
                            "TableName": self._table_name,
                            "Item": self._serialize_item(
                                {
                                    "PK": self._evt_pk(event_id),
                                    "SK": f"TBL#{tbl.id}",
                                    "data": tbl.model_dump(mode="json"),
                                }
                            ),
                        }
                    }
                )
            self._run_atomic_transaction(tx_items)
            return self.get_event(event_id)

        batch_id = f"tblimp-{uuid.uuid4().hex[:10]}"
        staged_items = [
            {
                "PK": self._evt_pk(event_id),
                "SK": f"BATCH#{batch_id}#TBL#{tbl.id}",
                "data": tbl.model_dump(mode="json"),
            }
            for tbl in venue.tables
        ]
        try:
            self._batch_write_items(staged_items)
        except Exception as exc:
            self._rollback_staged_import(
                event_id, batch_id, [i["SK"] for i in staged_items]
            )
            raise ImportFailedError(
                f"Staged table import '{batch_id}' failed and was rolled back cleanly."
            ) from exc

        try:
            self._run_atomic_transaction(
                [
                    self._bump_meta_revision(
                        event_id,
                        expected_revision,
                        {"venue_meta": venue_meta, "active_tbl_batch": batch_id},
                    )
                ]
            )
        except Exception:
            self._rollback_staged_import(
                event_id, batch_id, [i["SK"] for i in staged_items]
            )
            raise
        return self.get_event(event_id)

    def upsert_households_and_guests(
        self,
        event_id: str,
        households: list[Household],
        guests: list[Guest],
        expected_revision: int,
        import_id: str | None = None,
    ) -> Event:
        resolved_import_id = import_id or f"imp-{uuid.uuid4().hex[:10]}"

        if import_id is not None:
            existing_imp = self._table.get_item(
                Key={"PK": self._evt_pk(event_id), "SK": f"IMPORT#{resolved_import_id}"}
            ).get("Item")
            if existing_imp and existing_imp.get("status") == "COMMITTED":
                return self.get_event(event_id)

        current = self.get_event(event_id)
        if current.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                f"current revision is {current.revision}."
            )

        new_seq = expected_revision + 1
        existing_guests_by_hh: dict[str, dict[str, Guest]] = {}
        for g in current.guests:
            if g.household_id:
                existing_guests_by_hh.setdefault(g.household_id, {})[g.id] = g
        for g in guests:
            if g.household_id:
                existing_guests_by_hh.setdefault(g.household_id, {})[g.id] = g

        if len(households) <= 90:
            tx_items: list[dict[str, Any]] = [
                self._bump_meta_revision(event_id, expected_revision),
                {
                    "Put": {
                        "TableName": self._table_name,
                        "Item": self._serialize_item(
                            {
                                "PK": self._evt_pk(event_id),
                                "SK": f"IMPORT#{resolved_import_id}",
                                "import_id": resolved_import_id,
                                "status": "COMMITTED",
                                "expected_revision": expected_revision,
                                "item_count": len(households),
                                "updated_at": datetime.now(timezone.utc).isoformat(),
                            }
                        ),
                    }
                },
            ]
            for hh in households:
                hh_guests = [
                    g.model_dump(mode="json")
                    for g in existing_guests_by_hh.get(hh.id, {}).values()
                ]
                tx_items.append(
                    {
                        "Put": {
                            "TableName": self._table_name,
                            "Item": self._serialize_item(
                                {
                                    "PK": self._evt_pk(event_id),
                                    "SK": f"HH#{hh.id}",
                                    "revision_seq": new_seq,
                                    "household": hh.model_dump(mode="json"),
                                    "guests": hh_guests,
                                }
                            ),
                        }
                    }
                )
            self._run_atomic_transaction(tx_items)
            return self.get_event(event_id)

        import_record = {
            "PK": self._evt_pk(event_id),
            "SK": f"IMPORT#{resolved_import_id}",
            "import_id": resolved_import_id,
            "status": "STAGING",
            "expected_revision": expected_revision,
            "item_count": len(households),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        staged_items: list[dict[str, Any]] = []
        for hh in households:
            hh_guests = [
                g.model_dump(mode="json")
                for g in existing_guests_by_hh.get(hh.id, {}).values()
            ]
            staged_items.append(
                {
                    "PK": self._evt_pk(event_id),
                    "SK": f"BATCH#{resolved_import_id}#HH#{hh.id}",
                    "revision_seq": new_seq,
                    "household": hh.model_dump(mode="json"),
                    "guests": hh_guests,
                }
            )

        staged_sks = [i["SK"] for i in staged_items]
        try:
            self._table.put_item(Item=_to_dynamo(import_record))
            self._batch_write_items(staged_items)
        except Exception as exc:
            self._rollback_staged_import(event_id, resolved_import_id, staged_sks)
            raise ImportFailedError(
                f"Bulk import '{resolved_import_id}' failed during staging and was rolled back; "
                f"event revision {expected_revision} remains unchanged."
            ) from exc

        commit_tx = [
            self._bump_meta_revision(
                event_id, expected_revision, append_hh_batch=resolved_import_id
            ),
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(
                        {
                            **import_record,
                            "status": "COMMITTED",
                            "updated_at": datetime.now(timezone.utc).isoformat(),
                        }
                    ),
                }
            },
        ]
        try:
            self._run_atomic_transaction(commit_tx)
        except Exception:
            self._rollback_staged_import(event_id, resolved_import_id, staged_sks)
            raise

        return self.get_event(event_id)

    def update_household_and_guests(
        self,
        event_id: str,
        household: Household,
        updated_guests: list[Guest],
        expected_revision: int,
    ) -> Event:
        current = self.get_event(event_id)
        if current.get_household(household.id) is None:
            raise NotFoundError(
                f"Household '{household.id}' not found in event '{event_id}'."
            )
        return self.upsert_households_and_guests(
            event_id=event_id,
            households=[household],
            guests=updated_guests,
            expected_revision=expected_revision,
        )

    def delete_guest(
        self, event_id: str, guest_id: str, expected_revision: int
    ) -> Event:
        current = self.get_event(event_id)
        if current.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                f"current revision is {current.revision}."
            )
        target_guest = current.get_guest(guest_id)
        if target_guest is None:
            raise NotFoundError(f"Guest '{guest_id}' not found in event '{event_id}'.")

        new_seq = expected_revision + 1
        tx_items: list[dict[str, Any]] = [
            self._bump_meta_revision(event_id, expected_revision)
        ]

        hh = (
            current.get_household(target_guest.household_id)
            if target_guest.household_id
            else None
        )
        if hh is not None:
            remaining_guests = [
                g
                for g in current.guests
                if g.household_id == hh.id and g.id != guest_id
            ]
            hh.guest_ids = [gid for gid in hh.guest_ids if gid != guest_id]
            tx_items.append(
                {
                    "Put": {
                        "TableName": self._table_name,
                        "Item": self._serialize_item(
                            {
                                "PK": self._evt_pk(event_id),
                                "SK": f"HH#{hh.id}",
                                "revision_seq": new_seq,
                                "deleted": len(hh.guest_ids) == 0,
                                "household": hh.model_dump(mode="json"),
                                "guests": [g.model_dump(mode="json") for g in remaining_guests],
                            }
                        ),
                    }
                }
            )

        for rule in current.rules:
            if guest_id in rule.guest_ids:
                rule.guest_ids = [gid for gid in rule.guest_ids if gid != guest_id]
                tx_items.append(
                    {
                        "Put": {
                            "TableName": self._table_name,
                            "Item": self._serialize_item(
                                {
                                    "PK": self._evt_pk(event_id),
                                    "SK": f"RULE#{rule.id}",
                                    "data": rule.model_dump(mode="json"),
                                }
                            ),
                        }
                    }
                )

        self._run_atomic_transaction(tx_items)
        return self.get_event(event_id)

    def add_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event:
        current = self.get_event(event_id)
        if any(r.id == rule.id for r in current.rules):
            raise DuplicateEntityError(f"Rule '{rule.id}' already exists.")

        tx_items = [
            self._bump_meta_revision(event_id, expected_revision),
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(
                        {
                            "PK": self._evt_pk(event_id),
                            "SK": f"RULE#{rule.id}",
                            "data": rule.model_dump(mode="json"),
                        }
                    ),
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            },
        ]
        self._run_atomic_transaction(tx_items)
        return self.get_event(event_id)

    def update_rule(
        self, event_id: str, rule: SeatingRule, expected_revision: int
    ) -> Event:
        current = self.get_event(event_id)
        if not any(r.id == rule.id for r in current.rules):
            raise NotFoundError(f"Rule '{rule.id}' not found in event '{event_id}'.")

        tx_items = [
            self._bump_meta_revision(event_id, expected_revision),
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(
                        {
                            "PK": self._evt_pk(event_id),
                            "SK": f"RULE#{rule.id}",
                            "data": rule.model_dump(mode="json"),
                        }
                    ),
                }
            },
        ]
        self._run_atomic_transaction(tx_items)
        return self.get_event(event_id)

    def delete_rule(
        self, event_id: str, rule_id: str, expected_revision: int
    ) -> Event:
        current = self.get_event(event_id)
        if not any(r.id == rule_id for r in current.rules):
            raise NotFoundError(f"Rule '{rule_id}' not found in event '{event_id}'.")

        tx_items = [
            self._bump_meta_revision(event_id, expected_revision),
            {
                "Delete": {
                    "TableName": self._table_name,
                    "Key": self._serialize_item(
                        {"PK": self._evt_pk(event_id), "SK": f"RULE#{rule_id}"}
                    ),
                }
            },
        ]
        self._run_atomic_transaction(tx_items)
        return self.get_event(event_id)

    def set_public_lookup(
        self,
        event_id: str,
        token_hash: str | None,
        enabled: bool,
        expected_revision: int,
    ) -> Event:
        current = self.get_event(event_id)
        if current.revision != expected_revision:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {expected_revision}, "
                f"current revision is {current.revision}."
            )

        tx_items: list[dict[str, Any]] = [
            self._bump_meta_revision(
                event_id,
                expected_revision,
                {
                    "public_lookup_enabled": enabled and bool(token_hash),
                    "public_lookup_token_hash": token_hash if enabled else None,
                },
            )
        ]
        if current.public_lookup_token_hash:
            tx_items.append(
                {
                    "Delete": {
                        "TableName": self._table_name,
                        "Key": self._serialize_item(
                            {"PK": f"PUB#{current.public_lookup_token_hash}", "SK": "META"}
                        ),
                    }
                }
            )
        if enabled and token_hash:
            tx_items.append(
                {
                    "Put": {
                        "TableName": self._table_name,
                        "Item": self._serialize_item(
                            {
                                "PK": f"PUB#{token_hash}",
                                "SK": "META",
                                "event_id": event_id,
                                "active": True,
                            }
                        ),
                    }
                }
            )

        self._run_atomic_transaction(tx_items)
        return self.get_event(event_id)

    def resolve_public_lookup_event(self, token_hash: str) -> Event:
        lookup = self._table.get_item(Key={"PK": f"PUB#{token_hash}", "SK": "META"})
        item = lookup.get("Item")
        if not item or not item.get("active"):
            raise NotFoundError("Public lookup link is invalid or has been revoked.")
        event = self.get_event(item["event_id"])
        if not event.public_lookup_enabled or event.public_lookup_token_hash != token_hash:
            raise NotFoundError("Public lookup link is invalid or has been revoked.")
        return event

    def save_plan(
        self, event_id: str, plan: SeatingPlan, expected_revision: int | None = None
    ) -> SeatingPlan:
        current = self.get_event(event_id)
        rev_to_check = expected_revision if expected_revision is not None else current.revision
        if current.revision != rev_to_check:
            raise RevisionConflictError(
                f"Stale update for event '{event_id}': expected revision {rev_to_check}, "
                f"current revision is {current.revision}."
            )

        stored_plan = SeatingPlan.model_validate(copy.deepcopy(plan).model_dump())
        new_latest = max(current.latest_plan_version, stored_plan.version)

        tx_items = [
            self._bump_meta_revision(
                event_id, rev_to_check, {"latest_plan_version": new_latest}
            ),
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(
                        {
                            "PK": self._evt_pk(event_id),
                            "SK": self._plan_sk(stored_plan.version),
                            "data": stored_plan.model_dump(mode="json"),
                        }
                    ),
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            },
            {
                "Put": {
                    "TableName": self._table_name,
                    "Item": self._serialize_item(
                        {
                            "PK": f"PLAN#{stored_plan.plan_id}",
                            "SK": "META",
                            "event_id": event_id,
                            "version": stored_plan.version,
                        }
                    ),
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            },
        ]
        try:
            self._client.transact_write_items(TransactItems=tx_items)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
                raise ImmutableRecordError(
                    f"Plan '{stored_plan.plan_id}' or version v{stored_plan.version} already exists and is immutable."
                ) from exc
            raise
        return stored_plan

    def list_plans(self, event_id: str) -> list[SeatingPlan]:
        self.get_event(event_id)
        resp = self._table.query(
            KeyConditionExpression=Key("PK").eq(self._evt_pk(event_id))
            & Key("SK").begins_with("PLAN#"),
            ScanIndexForward=False,
        )
        return [
            SeatingPlan.model_validate(_from_dynamo(item["data"]))
            for item in resp.get("Items", [])
        ]

    def get_plan(self, plan_id: str) -> SeatingPlan:
        lookup = self._table.get_item(Key={"PK": f"PLAN#{plan_id}", "SK": "META"})
        item = lookup.get("Item")
        if not item:
            raise NotFoundError(f"Plan '{plan_id}' was not found.")
        return self.get_plan_by_version(item["event_id"], int(item["version"]))

    def get_plan_by_version(self, event_id: str, version: int) -> SeatingPlan:
        resp = self._table.get_item(
            Key={"PK": self._evt_pk(event_id), "SK": self._plan_sk(version)}
        )
        item = resp.get("Item")
        if not item:
            raise NotFoundError(
                f"Plan version v{version} not found for event '{event_id}'."
            )
        return SeatingPlan.model_validate(_from_dynamo(item["data"]))

    def save_job(self, job: SolveJob) -> SolveJob:
        stored = SolveJob.model_validate(copy.deepcopy(job).model_dump())
        self._table.put_item(
            Item=_to_dynamo(
                {
                    "PK": self._evt_pk(stored.event_id),
                    "SK": f"JOB#{stored.job_id}",
                    "data": stored.model_dump(mode="json"),
                }
            )
        )
        self._table.put_item(
            Item=_to_dynamo(
                {
                    "PK": f"JOB#{stored.job_id}",
                    "SK": "META",
                    "event_id": stored.event_id,
                }
            )
        )
        return stored

    def get_job(self, job_id: str) -> SolveJob:
        lookup = self._table.get_item(Key={"PK": f"JOB#{job_id}", "SK": "META"})
        idx = lookup.get("Item")
        if not idx:
            raise NotFoundError(f"Job '{job_id}' was not found.")
        resp = self._table.get_item(
            Key={"PK": self._evt_pk(idx["event_id"]), "SK": f"JOB#{job_id}"}
        )
        item = resp.get("Item")
        if not item:
            raise NotFoundError(f"Job '{job_id}' was not found.")
        return SolveJob.model_validate(_from_dynamo(item["data"]))

    def save_candidate_plan(self, job_id: str, seed: int, plan: SeatingPlan) -> None:
        stored = SeatingPlan.model_validate(copy.deepcopy(plan).model_dump())
        self._table.put_item(
            Item=_to_dynamo(
                {
                    "PK": self._evt_pk(stored.event_id),
                    "SK": self._cand_sk(job_id, seed),
                    "data": stored.model_dump(mode="json"),
                }
            )
        )

    def get_candidate_plan(
        self, event_id: str, job_id: str, seed: int
    ) -> SeatingPlan:
        resp = self._table.get_item(
            Key={"PK": self._evt_pk(event_id), "SK": self._cand_sk(job_id, seed)}
        )
        item = resp.get("Item")
        if not item:
            raise NotFoundError(
                f"Candidate plan for job '{job_id}' (seed={seed}) was not found."
            )
        return SeatingPlan.model_validate(_from_dynamo(item["data"]))

    def delete_candidate_plans(self, event_id: str, job_id: str) -> None:
        resp = self._table.query(
            KeyConditionExpression=Key("PK").eq(self._evt_pk(event_id))
            & Key("SK").begins_with(f"CAND#{job_id}#")
        )
        for item in resp.get("Items", []):
            self._table.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})

    def clear(self) -> None:
        raise NotImplementedError("clear() is only supported for local InMemoryEventRepository.")