import sys
import uuid
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.domain.enums import (
    AccessibilityNeed,
    RulePriority,
    RuleType,
    SolverStatus,
    ThermalZone,
)
from app.domain.event import Event
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.repositories.base import ImmutableRecordError, RevisionConflictError
from app.repositories.dynamodb import DynamoDBEventRepository
from app.solver.engine import solve_seating_plan
from app.solver.repair import repair_seating_plan


def main() -> None:
    endpoint = "http://127.0.0.1:8001"
    table_name = "baithak-local-verify"
    run_id = uuid.uuid4().hex[:8]
    event_id = f"evt-ddb-{run_id}"
    bulk_id = f"evt-bulk-{run_id}"

    repo = DynamoDBEventRepository(table_name=table_name, endpoint_url=endpoint)
    print(f"[1/7] Connected to DynamoDB Local ({endpoint}) using table '{table_name}'.")

    # 1. Event creation
    ev = repo.create_event(
        Event(
            id=event_id,
            owner_sub="local-org-1",
            name="Meera & Kabir Local DDB Test",
            city="Udaipur",
            couple_names="Meera & Kabir",
        )
    )
    assert ev.revision == 1

    # 2. Venue + Guest & Household persistence
    venue = Venue(
        name="Jagmandir Courtyard",
        areas=[SeatingArea(id="a1", name="Main Courtyard", max_capacity=20, is_step_free=True)],
        tables=[
            SeatingTable(
                id="t1",
                name="Table 01 · Warm",
                area_id="a1",
                capacity=6,
                step_free=True,
                wheelchair_capacity=2,
                thermal_zone=ThermalZone.WARM,
            ),
            SeatingTable(
                id="t2",
                name="Table 02 · Neutral",
                area_id="a1",
                capacity=6,
                step_free=True,
                wheelchair_capacity=1,
                thermal_zone=ThermalZone.NEUTRAL,
            ),
        ],
    )
    ev = repo.save_venue(event_id, venue, expected_revision=1)
    assert ev.revision == 2

    ev = repo.upsert_households_and_guests(
        event_id,
        [
            Household(id="hh1", name="Singhania Core", guest_ids=["g1", "g2"], is_vip=True),
            Household(id="hh2", name="Friends", guest_ids=["g3"]),
        ],
        [
            Guest(
                id="g1",
                full_name="Dadi Gayatri",
                household_id="hh1",
                cold_sensitive=True,
                accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
                is_vip=True,
            ),
            Guest(id="g2", full_name="Rajendra", household_id="hh1", is_vip=True),
            Guest(id="g3", full_name="Vikram", household_id="hh2"),
        ],
        expected_revision=2,
    )
    assert ev.revision == 3
    assert len(ev.households) == 2
    assert len(ev.guests) == 3
    print("[2/7] Event, venue, households, and guests persisted cleanly (rev=3).")

    # 3. Rule persistence
    ev = repo.add_rule(
        event_id,
        SeatingRule(
            id="r1",
            type=RuleType.SEPARATE,
            title="Keep g2 and g3 apart",
            priority=RulePriority.REQUIRED,
            guest_ids=["g2", "g3"],
        ),
        expected_revision=3,
    )
    assert ev.revision == 4
    assert len(ev.rules) == 1
    print("[3/7] Seating rule persisted cleanly (rev=4).")

    # 4. Stale revision conflict check
    try:
        repo.add_rule(
            event_id,
            SeatingRule(
                id="r-stale",
                type=RuleType.KEEP_TOGETHER,
                title="Should fail stale check",
                priority=RulePriority.PREFERRED,
            ),
            expected_revision=3,
        )
        raise AssertionError("Expected RevisionConflictError was not raised!")
    except RevisionConflictError:
        print("[4/7] Optimistic expected_revision conflict rejected stale write cleanly.")

    # 5. Seating plan v1 + Immutability
    plan_v1 = solve_seating_plan(ev, seed=42, version=1)
    assert plan_v1.status == SolverStatus.VALID
    saved_v1 = repo.save_plan(event_id, plan_v1, expected_revision=4)
    assert saved_v1.version == 1

    try:
        repo.save_plan(event_id, plan_v1)
        raise AssertionError("Expected ImmutableRecordError was not raised!")
    except ImmutableRecordError:
        print("[5/7] Plan v1 persisted and immutability guard rejected overwrite.")

    # 6. Late RSVP Repair + Fresh Repository Reload (Persistence Verification)
    ev = repo.upsert_households_and_guests(
        event_id,
        [Household(id="hh3", name="Late Arrival", guest_ids=["g4"])],
        [Guest(id="g4", full_name="Late Guest", household_id="hh3")],
        expected_revision=5,
    )
    assert ev.revision == 6
    proposal, plan_v2 = repair_seating_plan(ev, saved_v1, seed=42)
    assert proposal.status == SolverStatus.VALID
    assert plan_v2 is not None
    assert plan_v2.version == 2
    assert plan_v2.parent_plan_id == saved_v1.plan_id
    repo.save_plan(event_id, plan_v2, expected_revision=6)

    fresh_repo = DynamoDBEventRepository(table_name=table_name, endpoint_url=endpoint)
    reloaded = fresh_repo.get_event(event_id)
    reloaded_plans = fresh_repo.list_plans(event_id)
    assert reloaded.revision == 7
    assert len(reloaded.guests) == 4
    assert len(reloaded.rules) == 1
    assert len(reloaded_plans) == 2
    assert {p.version for p in reloaded_plans} == {1, 2}
    print("[6/7] Repair v2 saved, v1 preserved, and fresh repo reload verified (rev=7).")

    # 7. Staged bulk import (>90 households) + idempotent retry
    fresh_repo.create_event(Event(id=bulk_id, owner_sub="local-org-1", name="Bulk Test"))
    bulk_hhs = [
        Household(id=f"bhh-{i:03d}", name=f"Bulk HH {i}", guest_ids=[f"bg-{i:03d}"])
        for i in range(105)
    ]
    bulk_guests = [
        Guest(id=f"bg-{i:03d}", full_name=f"Bulk Guest {i}", household_id=f"bhh-{i:03d}")
        for i in range(105)
    ]
    imp_id = f"imp-{run_id}"
    committed = fresh_repo.upsert_households_and_guests(
        bulk_id, bulk_hhs, bulk_guests, expected_revision=1, import_id=imp_id
    )
    assert committed.revision == 2
    assert len(committed.households) == 105
    assert len(committed.guests) == 105

    retried = fresh_repo.upsert_households_and_guests(
        bulk_id, bulk_hhs, bulk_guests, expected_revision=1, import_id=imp_id
    )
    assert retried.revision == 2
    assert len(retried.households) == 105
    print("[7/7] Staged 105-household bulk import + idempotent retry verified.")
    print("\nALL 7 DYNAMODB LOCAL PERSISTENCE CHECKS PASSED!")


if __name__ == "__main__":
    main()