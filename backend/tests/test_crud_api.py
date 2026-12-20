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


def test_create_list_and_get_event() -> None:
    headers = _auth_headers()
    res = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "name": "Meera & Kabir Reception",
            "event_date": "2026-11-21",
            "city": "Udaipur",
            "couple_names": "Meera & Kabir",
        },
    )
    assert res.status_code == 201
    event = res.json()
    assert event["revision"] == 1

    list_res = client.get("/api/v1/events", headers=headers)
    assert list_res.status_code == 200
    assert list_res.json()["total"] == 1

    get_res = client.get(f"/api/v1/events/{event['id']}", headers=headers)
    assert get_res.status_code == 200
    assert get_res.json()["name"] == "Meera & Kabir Reception"


def test_venue_tables_and_stale_revision_conflict() -> None:
    headers = _auth_headers()
    ev = client.post(
        "/api/v1/events", headers=headers, json={"name": "Jaipur Durbar"}
    ).json()
    event_id = ev["id"]

    venue_payload = {
        "expected_revision": 1,
        "venue": {
            "name": "Jagmandir Courtyard",
            "location": "Udaipur",
            "areas": [
                {"id": "area-1", "name": "Mandap Courtyard", "max_capacity": 24, "is_step_free": True}
            ],
            "tables": [
                {
                    "id": "tbl-1",
                    "name": "Table 01",
                    "area_id": "area-1",
                    "capacity": 8,
                    "thermal_zone": "warm",
                    "step_free": True,
                    "wheelchair_capacity": 2,
                }
            ],
        },
    }
    res = client.put(
        f"/api/v1/events/{event_id}/venue", headers=headers, json=venue_payload
    )
    assert res.status_code == 200
    assert res.json()["revision"] == 2
    assert res.json()["venue"]["total_capacity"] == 8

    stale_res = client.put(
        f"/api/v1/events/{event_id}/venue", headers=headers, json=venue_payload
    )
    assert stale_res.status_code == 409
    assert stale_res.json()["error_code"] == "REVISION_CONFLICT"


def test_explicit_households_do_not_auto_merge_same_family_group() -> None:
    headers = _auth_headers()
    ev = client.post(
        "/api/v1/events", headers=headers, json={"name": "Udaipur Gala"}
    ).json()
    event_id = ev["id"]

    res = client.post(
        f"/api/v1/events/{event_id}/households",
        headers=headers,
        json={
            "expected_revision": 1,
            "households": [
                {
                    "name": "Rajendra Household",
                    "guests": [
                        {"full_name": "Rajendra Singhania", "family_group": "Singhania"},
                        {"full_name": "Vasundhara Singhania", "family_group": "Singhania"},
                    ],
                }
            ],
            "guests": [
                {"full_name": "Cousin Vikram", "family_group": "Singhania"},
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert len(body["households"]) == 2
    assert len(body["guests"]) == 3


def test_csv_bulk_import_preserves_wedding_side_guest_delete_and_rules_crud() -> None:
    headers = _auth_headers()
    ev = client.post(
        "/api/v1/events", headers=headers, json={"name": "Sangeet Night"}
    ).json()
    event_id = ev["id"]

    csv_text = (
        "Full Name,Category,Wedding Side,Family Group,Household ID,Household Name,Age Group,Cold Sensitive,Accessibility\n"
        "Dadi Gayatri,Elders & Dignitaries,Bride,Singhania,hh-1,Singhania Core,Elder (65+),true,Wheelchair Access\n"
        "Aarav Singhania,Bride Family,Bride,Singhania,hh-1,Singhania Core,Young Adult,false,None\n"
        "Rohan Mehta,Close Friends,Groom,Friends,,,Adult,false,None\n"
    )
    imp_res = client.post(
        f"/api/v1/events/{event_id}/households/import-csv",
        headers=headers,
        json={"expected_revision": 1, "csv_text": csv_text},
    )
    assert imp_res.status_code == 200
    imp_data = imp_res.json()
    assert imp_data["revision"] == 2
    assert len(imp_data["households"]) == 2
    assert len(imp_data["guests"]) == 3

    dadi = next(g for g in imp_data["guests"] if g["full_name"] == "Dadi Gayatri")
    assert dadi["cold_sensitive"] is True
    assert dadi["seat_units"] == 2
    assert dadi["wedding_side"] == "Bride"

    rohan = next(g for g in imp_data["guests"] if g["full_name"] == "Rohan Mehta")
    assert rohan["wedding_side"] == "Groom"

    rule_res = client.post(
        f"/api/v1/events/{event_id}/rules",
        headers=headers,
        json={
            "expected_revision": 2,
            "type": "separate",
            "title": "Keep rivals apart",
            "priority": "Required",
            "guest_ids": [imp_data["guests"][0]["id"], imp_data["guests"][2]["id"]],
        },
    )
    assert rule_res.status_code == 201
    rule_id = rule_res.json()["rules"][0]["id"]
    assert rule_res.json()["revision"] == 3

    upd_rule = client.patch(
        f"/api/v1/events/{event_id}/rules/{rule_id}",
        headers=headers,
        json={
            "expected_revision": 3,
            "type": "separate",
            "title": "Keep rivals apart",
            "enabled": False,
            "priority": "Required",
            "guest_ids": [imp_data["guests"][0]["id"], imp_data["guests"][2]["id"]],
        },
    )
    assert upd_rule.status_code == 200
    assert upd_rule.json()["rules"][0]["enabled"] is False
    assert upd_rule.json()["revision"] == 4

    del_guest = client.delete(
        f"/api/v1/events/{event_id}/guests/{imp_data['guests'][2]['id']}",
        headers=headers,
        params={"expected_revision": 4},
    )
    assert del_guest.status_code == 200
    assert len(del_guest.json()["guests"]) == 2
    assert del_guest.json()["revision"] == 5

    del_res = client.delete(
        f"/api/v1/events/{event_id}/rules/{rule_id}",
        headers=headers,
        params={"expected_revision": 5},
    )
    assert del_res.status_code == 200
    assert len(del_res.json()["rules"]) == 0


def test_owner_delete_event_cascades_plans_guests_rules_and_public_lookup() -> None:
    headers = _auth_headers()
    eid = client.post(
        "/api/v1/events", headers=headers, json={"name": "Cascade Delete Gala"}
    ).json()["id"]

    client.put(
        f"/api/v1/events/{eid}/venue",
        headers=headers,
        json={
            "expected_revision": 1,
            "venue": {
                "name": "Courtyard",
                "areas": [{"id": "a1", "name": "Main", "max_capacity": 12}],
                "tables": [{"id": "t1", "name": "Table 01", "area_id": "a1", "capacity": 6}],
            },
        },
    )
    client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers,
        json={
            "expected_revision": 2,
            "households": [
                {
                    "id": "hh1",
                    "name": "Core",
                    "guests": [
                        {"id": "g1", "full_name": "Guest One", "wedding_side": "Bride"},
                        {"id": "g2", "full_name": "Guest Two", "wedding_side": "Groom"},
                    ],
                }
            ],
        },
    )
    client.post(
        f"/api/v1/events/{eid}/rules",
        headers=headers,
        json={
            "expected_revision": 3,
            "type": "keep_together",
            "title": "Keep 1 & 2",
            "priority": "Required",
            "guest_ids": ["g1", "g2"],
        },
    )
    job_id = client.post(
        f"/api/v1/events/{eid}/solve", headers=headers, json={"seed": 42}
    ).json()["job_id"]
    plan_id = client.get(f"/api/v1/jobs/{job_id}", headers=headers).json()["plan_id"]
    assert plan_id is not None

    ev_now = client.get(f"/api/v1/events/{eid}", headers=headers).json()
    tok = client.post(
        f"/api/v1/events/{eid}/public-lookup/enable",
        headers=headers,
        json={"expected_revision": ev_now["revision"]},
    ).json()["lookup_token"]

    assert (
        client.get("/api/v1/public/find", params={"token": tok, "guest_name": "Guest One"}).json()[
            "found"
        ]
        is True
    )

    del_res = client.delete(f"/api/v1/events/{eid}", headers=headers)
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True
    assert del_res.json()["event_id"] == eid

    assert client.get(f"/api/v1/events/{eid}", headers=headers).status_code == 404
    assert client.get(f"/api/v1/plans/{plan_id}", headers=headers).status_code == 404
    assert client.get(f"/api/v1/jobs/{job_id}", headers=headers).status_code == 404
    assert (
        client.get("/api/v1/public/find", params={"token": tok, "guest_name": "Guest One"}).status_code
        == 404
    )
    assert client.get("/api/v1/events", headers=headers).json()["total"] == 0

    # Repeating delete on an already-deleted event returns 404 NOT_FOUND
    repeat_del = client.delete(f"/api/v1/events/{eid}", headers=headers)
    assert repeat_del.status_code == 404
    assert repeat_del.json()["error_code"] == "NOT_FOUND"


def test_delete_missing_event_returns_404_and_minimal_event_deletes_cleanly() -> None:
    headers = _auth_headers()

    missing_res = client.delete("/api/v1/events/evt-does-not-exist", headers=headers)
    assert missing_res.status_code == 404
    assert missing_res.json()["error_code"] == "NOT_FOUND"

    eid = client.post(
        "/api/v1/events", headers=headers, json={"name": "Minimal Draft Wedding"}
    ).json()["id"]
    ok_del = client.delete(f"/api/v1/events/{eid}", headers=headers)
    assert ok_del.status_code == 200
    assert ok_del.json()["deleted"] is True
    assert client.get("/api/v1/events", headers=headers).json()["total"] == 0