import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.domain.enums import (
    AccessibilityNeed,
    RulePriority,
    RuleType,
    SolverMode,
    SolverStatus,
    ThermalZone,
    ZoneProximity,
)
from app.domain.event import Event, SolveJob
from app.domain.guest import Guest, Household
from app.domain.rule import SeatingRule
from app.domain.venue import SeatingArea, SeatingTable, Venue
from app.main import app
from app.repositories.base import ImmutableRecordError, NotFoundError
from app.repositories.factory import get_repository
from app.stepfunctions_handlers import (
    compute_deterministic_seeds,
    finalize_best_plan,
    mark_job_failed,
    prepare_seed_candidates,
    run_seed_worker,
)
from tests.test_dynamodb_repo import _make_mock_repo

client = TestClient(app)


def _seed_sample_event_in_repo(repo) -> Event:
    venue = Venue(
        name="Jagmandir Courtyard",
        areas=[
            SeatingArea(id="a1", name="Courtyard", max_capacity=20, is_step_free=True),
            SeatingArea(id="a2", name="Terrace", max_capacity=10, is_step_free=False),
        ],
        tables=[
            SeatingTable(
                id="t1",
                name="Table 01 · Warm",
                area_id="a1",
                capacity=6,
                proximity=ZoneProximity.NEAR_STAGE,
                step_free=True,
                wheelchair_capacity=2,
                thermal_zone=ThermalZone.WARM,
                near_heater=True,
                vip_reserved=True,
                x=1.0,
                y=1.0,
            ),
            SeatingTable(
                id="t2",
                name="Table 02 · Neutral",
                area_id="a1",
                capacity=6,
                proximity=ZoneProximity.CENTRAL_COURTYARD,
                step_free=True,
                wheelchair_capacity=1,
                thermal_zone=ThermalZone.NEUTRAL,
                x=4.0,
                y=2.0,
            ),
            SeatingTable(
                id="t3",
                name="Table 03 · Draughty",
                area_id="a2",
                capacity=6,
                proximity=ZoneProximity.TERRACE_EDGE,
                step_free=False,
                thermal_zone=ThermalZone.DRAUGHTY,
                x=8.0,
                y=6.0,
            ),
        ],
    )
    guests = [
        Guest(
            id="g1",
            full_name="Dadi Gayatri",
            household_id="hh1",
            cold_sensitive=True,
            is_vip=True,
            accessibility=AccessibilityNeed.WHEELCHAIR_ACCESS,
        ),
        Guest(id="g2", full_name="Rajendra", household_id="hh1", is_vip=True),
        Guest(id="g3", full_name="Rohan", household_id="hh2"),
        Guest(id="g4", full_name="Vikram", household_id="hh3"),
    ]
    households = [
        Household(id="hh1", name="Singhania Core", guest_ids=["g1", "g2"], is_vip=True),
        Household(id="hh2", name="Friends A", guest_ids=["g3"]),
        Household(id="hh3", name="Friends B", guest_ids=["g4"]),
    ]
    rules = [
        SeatingRule(
            id="r1",
            type=RuleType.SEPARATE,
            title="Keep Rohan and Vikram apart",
            priority=RulePriority.REQUIRED,
            guest_ids=["g3", "g4"],
        )
    ]
    ev = Event(
        id="evt-sfn-1",
        owner_sub="org-sub-1",
        name="Meera & Kabir Step Functions Test",
        venue=venue,
        households=households,
        guests=guests,
        rules=rules,
    )
    return repo.create_event(ev)


def test_compute_deterministic_seeds_are_controlled_and_distinct() -> None:
    seeds_a = compute_deterministic_seeds(42)
    seeds_b = compute_deterministic_seeds(42)
    assert seeds_a == seeds_b == [42, 143, 253, 349]
    assert len(set(seeds_a)) == 4

    # Even near max seed wrap-around, 4 unique deterministic seeds are emitted
    near_max = compute_deterministic_seeds(2_147_483_640)
    assert len(near_max) == 4
    assert len(set(near_max)) == 4


def test_parallel_step_functions_workflow_selects_best_valid_plan_and_stores_immutable_version() -> None:
    repo = get_repository()
    ev = _seed_sample_event_in_repo(repo)
    job = repo.save_job(
        SolveJob(job_id="job-sfn-1", event_id=ev.id, mode=SolverMode.RESPECT_LOCKS, seed=42)
    )

    prep = prepare_seed_candidates(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "base_seed": 42,
            "time_budget_ms": 2000,
            "label": "Parallel Gala v1",
        },
        repo=repo,
    )
    assert repo.get_job(job.job_id).status == "RUNNING"
    assert len(prep["candidates"]) == 4

    # Simulate Step Functions Map parallel execution across all 4 deterministic seeds
    with ThreadPoolExecutor(max_workers=4) as pool:
        cand_results = list(
            pool.map(lambda cand: run_seed_worker(cand, repo=repo), prep["candidates"])
        )

    assert len(cand_results) == 4
    assert all(c["solver_status"] == "VALID" and c["is_valid"] for c in cand_results)

    final_out = finalize_best_plan(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "label": "Parallel Gala v1",
            "candidate_results": cand_results,
        },
        repo=repo,
    )

    assert final_out["status"] == "COMPLETED"
    assert final_out["solver_status"] == "VALID"
    assert final_out["plan_version"] == 1
    assert final_out["soft_score"] == max(c["soft_score"] for c in cand_results)

    stored_plans = repo.list_plans(ev.id)
    assert len(stored_plans) == 1
    assert stored_plans[0].plan_id == final_out["plan_id"]
    assert stored_plans[0].validation_report.is_valid is True

    # Temporary candidate records are cleaned up after finalization
    for cand in prep["candidates"]:
        with pytest.raises(NotFoundError):
            repo.get_candidate_plan(ev.id, job.job_id, cand["seed"])

    # Final stored plan is immutable
    with pytest.raises(ImmutableRecordError):
        repo.save_plan(ev.id, stored_plans[0])


def test_finalize_independently_rejects_tampered_invalid_candidate() -> None:
    repo = get_repository()
    ev = _seed_sample_event_in_repo(repo)
    job = repo.save_job(SolveJob(job_id="job-tamper", event_id=ev.id, seed=42))

    prep = prepare_seed_candidates(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "base_seed": 42,
            "time_budget_ms": 2000,
        },
        repo=repo,
    )
    cand_42 = run_seed_worker(prep["candidates"][0], repo=repo)
    cand_143 = run_seed_worker(prep["candidates"][1], repo=repo)

    # Tamper stored candidate 143 so Dadi (cold-sensitive + wheelchair) is placed on draughty/stepped t3
    tampered_plan = repo.get_candidate_plan(ev.id, job.job_id, cand_143["seed"])
    tampered_plan.guest_assignments["g1"] = "t3"
    tampered_plan.household_assignments["hh1"] = "t3"
    repo.save_candidate_plan(job.job_id, cand_143["seed"], tampered_plan)

    # Even if candidate_results claims seed 143 has a huge soft_score, finalize_best_plan
    # independently re-validates hard constraints and falls back to valid seed 42.
    cand_143["soft_score"] = 99999.0
    final_out = finalize_best_plan(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "candidate_results": [cand_42, cand_143],
        },
        repo=repo,
    )

    assert final_out["status"] == "COMPLETED"
    assert final_out["solver_status"] == "VALID"
    assert final_out["winning_seed"] == cand_42["seed"]
    saved = repo.get_plan(final_out["plan_id"])
    assert saved.validation_report.is_valid is True


def test_branch_failure_resilience_timeout_classification_and_mark_job_failed() -> None:
    repo = get_repository()
    ev = _seed_sample_event_in_repo(repo)
    job = repo.save_job(SolveJob(job_id="job-resilient", event_id=ev.id, seed=42))

    prep = prepare_seed_candidates(
        {"job_id": job.job_id, "event_id": ev.id, "base_seed": 42}, repo=repo
    )
    valid_cand = run_seed_worker(prep["candidates"][0], repo=repo)

    # 1 crashed branch + 1 timed-out branch + 1 valid branch -> valid branch wins
    out = finalize_best_plan(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "candidate_results": [
                {"seed": 999, "solver_status": "FAILED", "is_valid": False, "error": "Lambda OOM"},
                {"seed": 888, "solver_status": "TIMEOUT", "is_valid": False, "error": "25s timeout"},
                valid_cand,
            ],
        },
        repo=repo,
    )
    assert out["status"] == "COMPLETED"
    assert out["solver_status"] == "VALID"

    # All branches timed out -> TIMEOUT (never falsely reported as INFEASIBLE)
    job_to = repo.save_job(SolveJob(job_id="job-to", event_id=ev.id, seed=42))
    to_out = finalize_best_plan(
        {
            "job_id": job_to.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "candidate_results": [
                {"seed": 42, "solver_status": "TIMEOUT", "is_valid": False, "error": "25s timeout"},
                {"seed": 143, "solver_status": "FAILED", "is_valid": False, "error": "Crash"},
            ],
        },
        repo=repo,
    )
    assert to_out["status"] == "COMPLETED"
    assert to_out["solver_status"] == "TIMEOUT"
    assert to_out["plan_id"] is None

    # Top-level failure handler updates job to FAILED cleanly
    job_fail = repo.save_job(SolveJob(job_id="job-fail", event_id=ev.id, seed=42))
    fail_res = mark_job_failed(
        {
            "job_id": job_fail.job_id,
            "event_id": ev.id,
            "error_info": {"Error": "States.Timeout", "Cause": "Workflow exceeded timeout"},
        },
        repo=repo,
    )
    assert fail_res["status"] == "FAILED"
    assert repo.get_job(job_fail.job_id).status == "FAILED"


def test_solve_endpoint_dispatches_to_step_functions_when_arn_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "sfn@baithak.in", "password": "Password123!"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "sfn@baithak.in", "password": "Password123!"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {tok}"}

    eid = client.post("/api/v1/events", headers=headers, json={"name": "Cloud SFN Event"}).json()[
        "id"
    ]

    started_executions: list[dict[str, str]] = []

    class _FakeSfnClient:
        def start_execution(self, **kwargs: str) -> dict[str, str]:
            started_executions.append(kwargs)
            return {"executionArn": "arn:aws:states:ap-south-1:123456789012:execution:baithak:1"}

    monkeypatch.setenv(
        "STEP_FUNCTIONS_STATE_MACHINE_ARN",
        "arn:aws:states:ap-south-1:123456789012:stateMachine:baithak-parallel-solver",
    )
    get_settings.cache_clear()
    monkeypatch.setattr("app.services.planning_service.boto3.client", lambda *_a, **_k: _FakeSfnClient())

    res = client.post(
        f"/api/v1/events/{eid}/solve",
        headers=headers,
        json={"mode": "respect_locks", "seed": 108, "time_budget_ms": 4000, "label": "Cloud Run"},
    )
    assert res.status_code == 202
    body = res.json()
    assert body["status"] == "PENDING"
    assert len(started_executions) == 1

    sfn_input = json.loads(started_executions[0]["input"])
    assert sfn_input == {
        "job_id": body["job_id"],
        "event_id": eid,
        "mode": "respect_locks",
        "base_seed": 108,
        "time_budget_ms": 4000,
        "label": "Cloud Run",
    }

    get_settings.cache_clear()


def test_asl_definition_and_dynamodb_candidate_cleanup() -> None:
    asl_path = Path(__file__).resolve().parent.parent / "statemachine" / "solve_parallel.asl.json"
    asl = json.loads(asl_path.read_text(encoding="utf-8"))

    assert asl["StartAt"] == "MarkJobRunningAndPrepareSeeds"
    map_state = asl["States"]["RunParallelSeedSolvers"]
    assert map_state["Type"] == "Map"
    assert map_state["MaxConcurrency"] == 4
    assert map_state["ItemsPath"] == "$.candidates"

    # Verify DynamoDB candidate storage & automatic cleanup on finalize or event delete
    ddb_repo, store = _make_mock_repo()
    ev = _seed_sample_event_in_repo(ddb_repo)
    job = ddb_repo.save_job(SolveJob(job_id="job-ddb-sfn", event_id=ev.id, seed=42))
    prep = prepare_seed_candidates(
        {"job_id": job.job_id, "event_id": ev.id, "base_seed": 42}, repo=ddb_repo
    )
    cand_results = [run_seed_worker(c, repo=ddb_repo) for c in prep["candidates"]]
    assert any(sk.startswith("CAND#job-ddb-sfn#") for (_pk, sk) in store.items)

    out = finalize_best_plan(
        {
            "job_id": job.job_id,
            "event_id": ev.id,
            "mode": "respect_locks",
            "candidate_results": cand_results,
        },
        repo=ddb_repo,
    )
    assert out["solver_status"] == "VALID"
    assert not any(sk.startswith("CAND#job-ddb-sfn#") for (_pk, sk) in store.items)

    ddb_repo.delete_event(ev.id)
    assert len(store.items) == 0