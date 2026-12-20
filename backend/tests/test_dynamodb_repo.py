from typing import Any

import pytest
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from app.domain.enums import RulePriority, RuleType
from app.domain.event import Event, SolveJob
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.repositories.base import (
    ImmutableRecordError,
    ImportFailedError,
    NotFoundError,
    RevisionConflictError,
)
from app.repositories.dynamodb import DynamoDBEventRepository, _from_dynamo, _to_dynamo
from app.solver.engine import solve_seating_plan


class _FakeDynamoStore:
    """Single-table DynamoDB simulator supporting conditional transactions & failure injection."""

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}
        self._deser = TypeDeserializer()
        self.fail_on_put_count: int | None = None
        self.put_calls: int = 0
        self.fail_on_delete_count: int | None = None
        self.delete_calls: int = 0

    def _deserialize(self, av_map: dict[str, Any]) -> dict[str, Any]:
        return {k: self._deser.deserialize(v) for k, v in av_map.items()}

    def transact_write_items(self, TransactItems: list[dict[str, Any]]) -> None:
        for entry in TransactItems:
            if "Put" in entry:
                item = self._deserialize(entry["Put"]["Item"])
                key = (item["PK"], item["SK"])
                cond = entry["Put"].get("ConditionExpression", "")
                if cond == "attribute_not_exists(PK)" and key in self.items:
                    raise ClientError(
                        {"Error": {"Code": "TransactionCanceledException"}},
                        "TransactWriteItems",
                    )
            elif "Update" in entry:
                key_raw = self._deserialize(entry["Update"]["Key"])
                key = (key_raw["PK"], key_raw["SK"])
                vals = self._deserialize(entry["Update"]["ExpressionAttributeValues"])
                stored = self.items.get(key)
                if not stored or stored.get("revision") != vals[":expected"]:
                    raise ClientError(
                        {
                            "Error": {"Code": "TransactionCanceledException"},
                            "CancellationReasons": [{"Code": "ConditionalCheckFailed"}],
                        },
                        "TransactWriteItems",
                    )

        for entry in TransactItems:
            if "Put" in entry:
                item = self._deserialize(entry["Put"]["Item"])
                self.items[(item["PK"], item["SK"])] = item
            elif "Delete" in entry:
                key_raw = self._deserialize(entry["Delete"]["Key"])
                self.items.pop((key_raw["PK"], key_raw["SK"]), None)
            elif "Update" in entry:
                key_raw = self._deserialize(entry["Update"]["Key"])
                key = (key_raw["PK"], key_raw["SK"])
                vals = self._deserialize(entry["Update"]["ExpressionAttributeValues"])
                stored = dict(self.items[key])
                stored["revision"] = vals[":new_rev"]
                stored["updated_at"] = vals[":now"]
                expr = entry["Update"]["UpdateExpression"].replace("SET ", "")
                if "committed_hh_batches = list_append(" in expr:
                    existing_batches = list(stored.get("committed_hh_batches", []))
                    existing_batches.extend(vals[":new_batch"])
                    stored["committed_hh_batches"] = existing_batches
                for k_val_name, v_val in vals.items():
                    if k_val_name.startswith(":v"):
                        for part in expr.split(","):
                            if "=" in part and k_val_name in part:
                                lhs = part.split("=")[0].strip()
                                stored[lhs] = v_val
                self.items[key] = stored


class _FakeTable:
    def __init__(self, store: _FakeDynamoStore) -> None:
        self._store = store

    @staticmethod
    def _extract_pk_and_sk_prefix(expr: Any) -> tuple[str, str | None]:
        d = expr.get_expression()
        vals = d["values"]
        op = d["operator"]
        if op == "=":
            return str(vals[1]), None
        if op == "AND":
            pk_val = _FakeTable._extract_pk_and_sk_prefix(vals[0])[0]
            sk_d = vals[1].get_expression()
            sk_prefix = str(sk_d["values"][1]) if sk_d["operator"] == "begins_with" else None
            return pk_val, sk_prefix
        raise ValueError(f"Unsupported key condition: {op}")

    def query(self, **kwargs: Any) -> dict[str, Any]:
        pk, sk_prefix = self._extract_pk_and_sk_prefix(kwargs["KeyConditionExpression"])
        matched = [
            v
            for (k_pk, k_sk), v in self._store.items.items()
            if k_pk == pk and (sk_prefix is None or k_sk.startswith(sk_prefix))
        ]
        matched.sort(key=lambda x: x["SK"], reverse=not kwargs.get("ScanIndexForward", True))
        return {"Items": matched}

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        item = self._store.items.get((Key["PK"], Key["SK"]))
        return {"Item": item} if item else {}

    def put_item(self, Item: dict[str, Any]) -> None:
        self._store.put_calls += 1
        if (
            self._store.fail_on_put_count is not None
            and self._store.put_calls == self._store.fail_on_put_count
        ):
            raise RuntimeError("Simulated DynamoDB throttling / network failure mid-batch!")
        self._store.items[(Item["PK"], Item["SK"])] = _from_dynamo(Item)

    def delete_item(self, Key: dict[str, Any]) -> None:
        self._store.delete_calls += 1
        if (
            self._store.fail_on_delete_count is not None
            and self._store.delete_calls == self._store.fail_on_delete_count
        ):
            raise RuntimeError("Simulated DynamoDB failure mid-delete!")
        self._store.items.pop((Key["PK"], Key["SK"]), None)


def _make_mock_repo() -> tuple[DynamoDBEventRepository, _FakeDynamoStore]:
    store = _FakeDynamoStore()
    repo = object.__new__(DynamoDBEventRepository)
    repo._table_name = "test-table"
    repo._client = store
    repo._table = _FakeTable(store)
    repo._serializer = TypeSerializer()
    repo._deserializer = TypeDeserializer()
    return repo, store


def test_dynamodb_single_table_keys_revisions_and_immutable_plans() -> None:
    repo, store = _make_mock_repo()

    ev = repo.create_event(Event(id="evt-ddb", name="Jaipur Gala"))
    assert ("EVT#evt-ddb", "META") in store.items
    assert ("EVENTS_INDEX", "EVT#evt-ddb") in store.items

    venue = Venue(
        name="Rambagh",
        areas=[SeatingArea(id="a1", name="Hall", max_capacity=10)],
        tables=[SeatingTable(id="t1", name="T1", area_id="a1", capacity=6, x=1.5, y=2.5)],
    )
    ev = repo.save_venue("evt-ddb", venue, expected_revision=1)
    assert ev.revision == 2
    assert ("EVT#evt-ddb", "TBL#t1") in store.items

    with pytest.raises(RevisionConflictError):
        repo.save_venue("evt-ddb", venue, expected_revision=1)

    ev = repo.upsert_households_and_guests(
        "evt-ddb",
        [Household(id="hh1", name="Core", guest_ids=["g1"])],
        [Guest(id="g1", full_name="Dadi", household_id="hh1", wedding_side="Bride")],
        expected_revision=2,
    )
    assert ("EVT#evt-ddb", "HH#hh1") in store.items

    plan = solve_seating_plan(ev, seed=42, version=1)
    saved_plan = repo.save_plan("evt-ddb", plan, expected_revision=ev.revision)
    assert saved_plan.version == 1
    assert ("EVT#evt-ddb", "PLAN#000001") in store.items
    assert ("PLAN#" + plan.plan_id, "META") in store.items

    with pytest.raises(ImmutableRecordError):
        repo.save_plan("evt-ddb", plan)

    fetched = repo.get_plan(plan.plan_id)
    assert fetched.plan_id == plan.plan_id
    assert _from_dynamo(_to_dynamo({"score": 12.34})) == {"score": 12.34}


def test_dynamodb_bulk_import_partial_failure_rollback_and_idempotent_retry() -> None:
    repo, store = _make_mock_repo()
    repo.create_event(Event(id="evt-bulk", name="400-Guest Bulk Gala"))

    hhs = [Household(id=f"hh-{i:03d}", name=f"HH {i}", guest_ids=[f"g-{i:03d}"]) for i in range(105)]
    guests = [Guest(id=f"g-{i:03d}", full_name=f"Guest {i}", household_id=f"hh-{i:03d}") for i in range(105)]

    store.fail_on_put_count = 40
    with pytest.raises(ImportFailedError):
        repo.upsert_households_and_guests(
            "evt-bulk", hhs, guests, expected_revision=1, import_id="imp-001"
        )

    after_fail = repo.get_event("evt-bulk")
    assert after_fail.revision == 1
    assert len(after_fail.households) == 0
    assert len(after_fail.guests) == 0
    assert store.items[("EVT#evt-bulk", "IMPORT#imp-001")]["status"] == "ROLLED_BACK"
    assert not any(sk.startswith("BATCH#imp-001") for (_pk, sk) in store.items)

    store.fail_on_put_count = None
    committed = repo.upsert_households_and_guests(
        "evt-bulk", hhs, guests, expected_revision=1, import_id="imp-001"
    )
    assert committed.revision == 2
    assert len(committed.households) == 105
    assert len(committed.guests) == 105
    assert store.items[("EVT#evt-bulk", "IMPORT#imp-001")]["status"] == "COMMITTED"

    retried = repo.upsert_households_and_guests(
        "evt-bulk", hhs, guests, expected_revision=1, import_id="imp-001"
    )
    assert retried.revision == 2
    assert len(retried.households) == 105


def test_dynamodb_delete_event_removes_all_items_and_indexes() -> None:
    repo, store = _make_mock_repo()

    ev = repo.create_event(
        Event(id="evt-del", owner_sub="org-sub-1", name="Delete Cleanup Gala")
    )
    ev = repo.save_venue(
        "evt-del",
        Venue(
            name="Courtyard",
            areas=[SeatingArea(id="a1", name="Main", max_capacity=10)],
            tables=[SeatingTable(id="t1", name="T1", area_id="a1", capacity=6)],
        ),
        expected_revision=ev.revision,
    )
    ev = repo.upsert_households_and_guests(
        "evt-del",
        [Household(id="hh1", name="Core", guest_ids=["g1"])],
        [Guest(id="g1", full_name="Guest One", household_id="hh1")],
        expected_revision=ev.revision,
    )
    ev = repo.add_rule(
        "evt-del",
        SeatingRule(
            id="r1",
            type=RuleType.KEEP_TOGETHER,
            title="Keep",
            priority=RulePriority.REQUIRED,
            guest_ids=["g1"],
        ),
        expected_revision=ev.revision,
    )
    ev = repo.set_public_lookup("evt-del", "hash-del-123", True, expected_revision=ev.revision)
    plan = solve_seating_plan(ev, seed=42, version=1)
    repo.save_plan("evt-del", plan, expected_revision=ev.revision)
    repo.save_job(SolveJob(job_id="job-del-1", event_id="evt-del"))

    assert len(store.items) > 0
    repo.delete_event("evt-del")
    assert len(store.items) == 0

    with pytest.raises(NotFoundError):
        repo.get_event("evt-del")
    with pytest.raises(NotFoundError):
        repo.get_plan(plan.plan_id)
    with pytest.raises(NotFoundError):
        repo.get_job("job-del-1")


def test_dynamodb_delete_event_partial_failure_is_retryable_without_orphans() -> None:
    repo, store = _make_mock_repo()

    ev = repo.create_event(
        Event(id="evt-del-retry", owner_sub="org-sub-1", name="Retry Delete Gala")
    )
    ev = repo.save_venue(
        "evt-del-retry",
        Venue(
            name="Courtyard",
            areas=[SeatingArea(id="a1", name="Main", max_capacity=10)],
            tables=[SeatingTable(id="t1", name="T1", area_id="a1", capacity=6)],
        ),
        expected_revision=ev.revision,
    )
    ev = repo.upsert_households_and_guests(
        "evt-del-retry",
        [Household(id="hh1", name="Core", guest_ids=["g1"])],
        [Guest(id="g1", full_name="Guest One", household_id="hh1")],
        expected_revision=ev.revision,
    )
    ev = repo.add_rule(
        "evt-del-retry",
        SeatingRule(
            id="r1",
            type=RuleType.KEEP_TOGETHER,
            title="Keep",
            priority=RulePriority.REQUIRED,
            guest_ids=["g1"],
        ),
        expected_revision=ev.revision,
    )
    ev = repo.set_public_lookup(
        "evt-del-retry", "hash-retry-123", True, expected_revision=ev.revision
    )
    plan = solve_seating_plan(ev, seed=42, version=1)
    repo.save_plan("evt-del-retry", plan, expected_revision=ev.revision)
    repo.save_job(SolveJob(job_id="job-retry-1", event_id="evt-del-retry"))

    # Inject transient failure during child item cleanup (5th delete_item call).
    store.fail_on_delete_count = 5
    with pytest.raises(RuntimeError):
        repo.delete_event("evt-del-retry")

    # Public token & discovery indexes were already revoked, while META remains for retry.
    assert ("PUB#hash-retry-123", "META") not in store.items
    assert ("EVENTS_INDEX", "EVT#evt-del-retry") not in store.items
    assert ("OWNER#org-sub-1", "EVT#evt-del-retry") not in store.items
    assert ("EVT#evt-del-retry", "META") in store.items

    # Clear failure and retry deletion -> finishes cleaning every remaining item cleanly.
    store.fail_on_delete_count = None
    repo.delete_event("evt-del-retry")
    assert len(store.items) == 0