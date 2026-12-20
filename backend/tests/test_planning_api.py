from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _auth_headers() -> dict[str, str]:
    client.post(
        "/api/v1/auth/register",
        json={"email": "planner@baithak.in", "password": "Password123!"},
    )
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "planner@baithak.in", "password": "Password123!"},
    )
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def _seed_event_via_api(headers: dict[str, str]) -> tuple[str, int, str]:
    ev = client.post(
        "/api/v1/events", headers=headers, json={"name": "Meera & Kabir Reception"}
    ).json()
    eid = ev["id"]

    rev = client.put(
        f"/api/v1/events/{eid}/venue",
        headers=headers,
        json={
            "expected_revision": 1,
            "venue": {
                "name": "Jagmandir",
                "areas": [
                    {"id": "a1", "name": "Courtyard", "max_capacity": 24, "is_step_free": True}
                ],
                "tables": [
                    {
                        "id": "t1",
                        "name": "Table 01 · Warm",
                        "area_id": "a1",
                        "capacity": 6,
                        "step_free": True,
                        "wheelchair_capacity": 2,
                        "thermal_zone": "warm",
                        "near_heater": True,
                        "vip_reserved": True,
                        "proximity": "Near Stage",
                    },
                    {
                        "id": "t2",
                        "name": "Table 02 · Neutral",
                        "area_id": "a1",
                        "capacity": 6,
                        "step_free": True,
                        "wheelchair_capacity": 1,
                        "thermal_zone": "neutral",
                    },
                ],
            },
        },
    ).json()["revision"]

    hh_res = client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers,
        json={
            "expected_revision": rev,
            "households": [
                {
                    "id": "hh-1",
                    "name": "Singhania Core",
                    "is_vip": True,
                    "importance_weight": 5.0,
                    "guests": [
                        {
                            "id": "g1",
                            "full_name": "Dadi Gayatri",
                            "cold_sensitive": True,
                            "accessibility": "Wheelchair Access",
                            "is_vip": True,
                        },
                        {"id": "g2", "full_name": "Rajendra", "is_vip": True},
                    ],
                },
                {
                    "id": "hh-2",
                    "name": "Friends",
                    "guests": [
                        {"id": "g3", "full_name": "Rohan"},
                        {"id": "g4", "full_name": "Devika"},
                    ],
                },
            ],
        },
    ).json()

    return eid, hh_res["revision"], "hh-2"


def test_full_solve_repair_restore_versions_and_diff_flow() -> None:
    headers = _auth_headers()
    eid, _rev, _ = _seed_event_via_api(headers)

    solve_res = client.post(
        f"/api/v1/events/{eid}/solve",
        headers=headers,
        json={"mode": "respect_locks", "seed": 42, "time_budget_ms": 3000},
    )
    assert solve_res.status_code == 202
    job_id = solve_res.json()["job_id"]

    job_res = client.get(f"/api/v1/jobs/{job_id}", headers=headers)
    assert job_res.status_code == 200
    job_data = job_res.json()
    assert job_data["status"] == "COMPLETED"
    assert job_data["solver_status"] == "VALID"
    assert job_data["plan_version"] == 1
    plan_v1_id = job_data["plan_id"]

    plan_res = client.get(f"/api/v1/plans/{plan_v1_id}", headers=headers)
    assert plan_res.status_code == 200
    assert plan_res.json()["validation_report"]["is_valid"] is True
    assert len(plan_res.json()["explanations"]) == 2

    ev_now = client.get(f"/api/v1/events/{eid}", headers=headers).json()
    hh_add = client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers,
        json={
            "expected_revision": ev_now["revision"],
            "households": [
                {
                    "id": "hh-late",
                    "name": "Late Cousins",
                    "guests": [{"id": "g5", "full_name": "Cousin Aarav"}],
                }
            ],
        },
    )
    assert hh_add.status_code == 200
    rev_after_late = hh_add.json()["revision"]

    repair_res = client.post(
        f"/api/v1/events/{eid}/repair",
        headers=headers,
        json={"expected_revision": rev_after_late, "mode": "respect_locks", "seed": 42},
    )
    assert repair_res.status_code == 200
    repair_body = repair_res.json()
    assert repair_body["proposal"]["status"] == "VALID"
    assert repair_body["proposal"]["applied"] is True
    assert repair_body["proposal"]["added_households"] == ["hh-late"]
    assert repair_body["new_plan"]["version"] == 2
    assert repair_body["new_plan"]["parent_plan_id"] == plan_v1_id

    plans_res = client.get(f"/api/v1/events/{eid}/plans", headers=headers)
    assert plans_res.status_code == 200
    assert plans_res.json()["total"] == 2

    diff_res = client.get(f"/api/v1/events/{eid}/plans/1/diff/2", headers=headers)
    assert diff_res.status_code == 200
    diff_data = diff_res.json()
    assert diff_data["plan_a_version"] == 1
    assert diff_data["plan_b_version"] == 2
    assert diff_data["added_households"] == ["hh-late"]

    ev_after_rep = client.get(f"/api/v1/events/{eid}", headers=headers).json()
    bad_restore = client.post(
        f"/api/v1/events/{eid}/plans/1/restore",
        headers=headers,
        json={"expected_revision": ev_after_rep["revision"]},
    )
    assert bad_restore.status_code == 400

    ok_restore = client.post(
        f"/api/v1/events/{eid}/plans/2/restore",
        headers=headers,
        json={"expected_revision": ev_after_rep["revision"]},
    )
    assert ok_restore.status_code == 200
    restored = ok_restore.json()
    assert restored["version"] == 3
    assert restored["source"] == "restore"
    assert restored["parent_version"] == 2


def test_infeasible_solve_job_does_not_store_invalid_plan() -> None:
    headers = _auth_headers()
    eid, rev, _ = _seed_event_via_api(headers)

    huge_guests = [{"full_name": f"Extra {i}"} for i in range(10)]
    client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers,
        json={
            "expected_revision": rev,
            "households": [{"id": "hh-huge", "name": "Too Big", "guests": huge_guests}],
        },
    )

    solve_res = client.post(
        f"/api/v1/events/{eid}/solve", headers=headers, json={"seed": 42}
    )
    assert solve_res.status_code == 202
    job_data = client.get(
        f"/api/v1/jobs/{solve_res.json()['job_id']}", headers=headers
    ).json()
    assert job_data["status"] == "COMPLETED"
    assert job_data["solver_status"] == "INFEASIBLE"
    assert job_data["plan_id"] is None
    assert (
        client.get(f"/api/v1/events/{eid}/plans", headers=headers).json()["total"] == 0
    )


def test_validate_manual_placement_enforces_all_hard_constraints() -> None:
    headers = _auth_headers()
    ev = client.post("/api/v1/events", headers=headers, json={"name": "Manual Guard"}).json()
    eid = ev["id"]

    rev = client.put(
        f"/api/v1/events/{eid}/venue",
        headers=headers,
        json={
            "expected_revision": 1,
            "venue": {
                "name": "Courtyard",
                "areas": [{"id": "a1", "name": "Main", "max_capacity": 20, "is_step_free": True}],
                "tables": [
                    {
                        "id": "t-warm",
                        "name": "Warm Accessible",
                        "area_id": "a1",
                        "capacity": 3,
                        "step_free": True,
                        "wheelchair_capacity": 1,
                        "thermal_zone": "warm",
                    },
                    {
                        "id": "t-draught",
                        "name": "Draughty Steps",
                        "area_id": "a1",
                        "capacity": 6,
                        "step_free": False,
                        "wheelchair_capacity": 0,
                        "thermal_zone": "draughty",
                    },
                ],
            },
        },
    ).json()["revision"]

    rev = client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers,
        json={
            "expected_revision": rev,
            "households": [
                {
                    "id": "hh-wc",
                    "name": "Elder Care",
                    "enforce_integrity": True,
                    "guests": [
                        {
                            "id": "g-wc1",
                            "full_name": "Dadi",
                            "cold_sensitive": True,
                            "accessibility": "Wheelchair Access",
                        },
                        {"id": "g-carer", "full_name": "Caregiver"},
                    ],
                },
                {
                    "id": "hh-wc2",
                    "name": "Second Wheelchair",
                    "guests": [
                        {
                            "id": "g-wc2",
                            "full_name": "Nana",
                            "accessibility": "Wheelchair Access",
                        }
                    ],
                },
                {
                    "id": "hh-solo",
                    "name": "Solo",
                    "guests": [{"id": "g-solo", "full_name": "Vikram"}],
                },
            ],
        },
    ).json()["revision"]

    client.post(
        f"/api/v1/events/{eid}/rules",
        headers=headers,
        json={
            "expected_revision": rev,
            "type": "separate",
            "title": "Keep Caregiver & Vikram apart",
            "priority": "Required",
            "guest_ids": ["g-carer", "g-solo"],
        },
    )

    baseline = {"g-wc1": "t-warm", "g-carer": "t-warm", "g-wc2": None, "g-solo": None}

    # 1. Splitting integrity-enforced household onto t-draught -> rejected (also steps/draughty)
    split_res = client.post(
        f"/api/v1/events/{eid}/validate-placement",
        headers=headers,
        json={
            "guest_id": "g-carer",
            "target_table_id": "t-draught",
            "current_guest_assignments": baseline,
        },
    )
    assert split_res.status_code == 200
    assert split_res.json()["is_valid"] is False

    # 2. Moving cold-sensitive wheelchair guest onto draughty/non-step-free table -> rejected
    draught_res = client.post(
        f"/api/v1/events/{eid}/validate-placement",
        headers=headers,
        json={
            "guest_id": "g-wc1",
            "target_table_id": "t-draught",
            "current_guest_assignments": baseline,
        },
    )
    assert draught_res.status_code == 200
    assert draught_res.json()["is_valid"] is False

    # 3. Exceeding capacity + wheelchair clearance on t-warm -> rejected
    wc_res = client.post(
        f"/api/v1/events/{eid}/validate-placement",
        headers=headers,
        json={
            "guest_id": "g-wc2",
            "target_table_id": "t-warm",
            "current_guest_assignments": baseline,
        },
    )
    assert wc_res.status_code == 200
    assert wc_res.json()["is_valid"] is False

    # 4. Valid placement of g-solo onto t-draught -> accepted
    ok_res = client.post(
        f"/api/v1/events/{eid}/validate-placement",
        headers=headers,
        json={
            "guest_id": "g-solo",
            "target_table_id": "t-draught",
            "current_guest_assignments": baseline,
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["is_valid"] is True