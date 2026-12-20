from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.core.auth import (
    DEV_CLIENT_ID,
    DEV_ISSUER,
    AuthError,
    get_dev_auth_state,
    verify_jwt_token,
)
from app.main import app
from app.utils.rate_limit import get_rate_limiter

client = TestClient(app)


def _register_and_login(email: str, password: str = "Pass1234!") -> tuple[dict[str, str], str]:
    reg = client.post("/api/v1/auth/register", json={"email": email, "password": password})
    assert reg.status_code == 200
    login = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    token = login.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}, login.json()["organiser_sub"]


def _forge_dev_token(**overrides: object) -> str:
    key = overrides.pop("_private_key", get_dev_auth_state()._private_key)
    now = datetime.now(timezone.utc)
    payload: dict[str, object] = {
        "sub": "dev-custom-sub",
        "email": "custom@baithak.in",
        "iss": DEV_ISSUER,
        "client_id": DEV_CLIENT_ID,
        "token_use": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=30)).timestamp()),
    }
    payload.update(overrides)
    return jwt.encode(payload, key, algorithm="RS256", headers={"kid": "baithak-dev-kid"})


def test_1_unauthenticated_request_rejected() -> None:
    assert client.get("/api/v1/events").status_code == 401
    assert client.post("/api/v1/events", json={"name": "No Auth"}).status_code == 401
    assert client.delete("/api/v1/events/evt-1").status_code == 401
    assert client.get("/api/v1/auth/me").status_code == 401


def test_2_invalid_token_rejected() -> None:
    res = client.get("/api/v1/events", headers={"Authorization": "Bearer not-a-valid-jwt"})
    assert res.status_code == 401
    assert res.json()["error_code"] == "UNAUTHORIZED"


def test_3_expired_token_rejected() -> None:
    past = datetime.now(timezone.utc) - timedelta(minutes=5)
    tok = _forge_dev_token(exp=int(past.timestamp()))
    res = client.get("/api/v1/events", headers={"Authorization": f"Bearer {tok}"})
    assert res.status_code == 401


def test_4_invalid_signature_rejected() -> None:
    attacker_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    tok = _forge_dev_token(_private_key=attacker_key)
    res = client.get("/api/v1/events", headers={"Authorization": f"Bearer {tok}"})
    assert res.status_code == 401


def test_5_wrong_issuer_rejected() -> None:
    tok = _forge_dev_token(iss="https://wrong-issuer.example.com")
    res = client.get("/api/v1/events", headers={"Authorization": f"Bearer {tok}"})
    assert res.status_code == 401


def test_6_wrong_client_id_rejected() -> None:
    tok = _forge_dev_token(client_id="wrong-app-client")
    res = client.get("/api/v1/events", headers={"Authorization": f"Bearer {tok}"})
    assert res.status_code == 401


def test_7_wrong_token_type_rejected() -> None:
    tok = _forge_dev_token(token_use="id")
    res = client.get("/api/v1/events", headers={"Authorization": f"Bearer {tok}"})
    assert res.status_code == 401


def test_8_valid_organiser_access_and_logout_revocation() -> None:
    headers, sub = _register_and_login("anjali@baithak.in")
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["sub"] == sub

    created = client.post(
        "/api/v1/events",
        headers=headers,
        json={"name": "Meera & Kabir"},
    )
    assert created.status_code == 201
    assert created.json()["owner_sub"] == sub

    out = client.post("/api/v1/auth/logout", headers=headers)
    assert out.status_code == 200
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_9_and_10_cross_organiser_access_blocked_and_ownership_enforced() -> None:
    headers_a, sub_a = _register_and_login("org_a@baithak.in")
    headers_b, _sub_b = _register_and_login("org_b@baithak.in")

    ev_res = client.post(
        "/api/v1/events",
        headers=headers_a,
        json={"name": "Organiser A Wedding", "owner_sub": "spoofed"},
    )
    assert ev_res.status_code == 201
    eid = ev_res.json()["id"]
    assert ev_res.json()["owner_sub"] == sub_a

    assert client.get("/api/v1/events", headers=headers_a).json()["total"] == 1
    assert client.get("/api/v1/events", headers=headers_b).json()["total"] == 0

    client.put(
        f"/api/v1/events/{eid}/venue",
        headers=headers_a,
        json={
            "expected_revision": 1,
            "venue": {
                "name": "Courtyard",
                "areas": [{"id": "a1", "name": "Main", "max_capacity": 10}],
                "tables": [{"id": "t1", "name": "Table 01", "area_id": "a1", "capacity": 6}],
            },
        },
    )
    client.post(
        f"/api/v1/events/{eid}/households",
        headers=headers_a,
        json={
            "expected_revision": 2,
            "households": [
                {"id": "hh1", "name": "Core", "guests": [{"id": "g1", "full_name": "Dadi Gayatri"}]}
            ],
        },
    )
    solve_res = client.post(f"/api/v1/events/{eid}/solve", headers=headers_a, json={"seed": 42})
    job_id = solve_res.json()["job_id"]
    plan_id = client.get(f"/api/v1/jobs/{job_id}", headers=headers_a).json()["plan_id"]

    assert client.get(f"/api/v1/events/{eid}", headers=headers_b).status_code == 403
    assert client.delete(f"/api/v1/events/{eid}", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/events/{eid}/households", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/events/{eid}/rules", headers=headers_b).status_code == 403
    assert client.post(f"/api/v1/events/{eid}/solve", headers=headers_b, json={}).status_code == 403
    assert client.get(f"/api/v1/jobs/{job_id}", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/events/{eid}/plans", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/plans/{plan_id}", headers=headers_b).status_code == 403
    assert (
        client.post(
            f"/api/v1/events/{eid}/public-lookup/enable",
            headers=headers_b,
            json={"expected_revision": 4},
        ).status_code
        == 403
    )


def test_11_and_12_public_lookup_privacy_rate_limit_and_revocation() -> None:
    headers, _ = _register_and_login("host@baithak.in")
    ev = client.post("/api/v1/events", headers=headers, json={"name": "Jaipur Gala"}).json()
    eid = ev["id"]

    client.put(
        f"/api/v1/events/{eid}/venue",
        headers=headers,
        json={
            "expected_revision": 1,
            "venue": {
                "name": "Rambagh",
                "areas": [{"id": "a1", "name": "Baradari Pavilion", "max_capacity": 12}],
                "tables": [{"id": "t1", "name": "Table 01 · Lotus", "area_id": "a1", "capacity": 6}],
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
                    "name": "Secret Household Name",
                    "guests": [
                        {
                            "id": "g1",
                            "full_name": "Dadi Gayatri",
                            "dietary": "Jain Secret",
                            "accessibility": "Wheelchair Access",
                            "cold_sensitive": True,
                        },
                        {"id": "g2", "full_name": "Other Guest"},
                        {
                            "id": "g3",
                            "full_name": "Declined Guest",
                            "rsvp_status": "Declined",
                        },
                    ],
                }
            ],
        },
    )
    client.post(f"/api/v1/events/{eid}/solve", headers=headers, json={"seed": 42})

    enable_res = client.post(
        f"/api/v1/events/{eid}/public-lookup/enable",
        headers=headers,
        json={"expected_revision": 4},
    )
    assert enable_res.status_code == 200
    lookup_token = enable_res.json()["lookup_token"]
    rev_now = enable_res.json()["revision"]

    find_res = client.get(
        "/api/v1/public/find",
        params={"token": lookup_token, "guest_name": "dadi gayatri"},
    )
    assert find_res.status_code == 200
    body = find_res.json()
    assert set(body.keys()) == {
        "found",
        "event_name",
        "guest_name",
        "table_name",
        "area_name",
        "message",
    }
    assert body["found"] is True
    assert body["table_name"] == "Table 01 · Lotus"
    assert body["area_name"] == "Baradari Pavilion"
    raw_json = find_res.text
    assert "Jain Secret" not in raw_json
    assert "Wheelchair" not in raw_json
    assert "Secret Household Name" not in raw_json
    assert "Other Guest" not in raw_json
    assert "host@baithak.in" not in raw_json
    assert eid not in raw_json

    # Non-matching or declined guest lookup must NOT leak event_name or internal metadata
    for candidate_name in ("Unknown Person", "Declined Guest"):
        miss_res = client.get(
            "/api/v1/public/find",
            params={"token": lookup_token, "guest_name": candidate_name},
        )
        assert miss_res.status_code == 200
        assert miss_res.json()["found"] is False
        assert miss_res.json()["event_name"] is None
        assert "Jaipur Gala" not in miss_res.text

    # Rotating token immediately invalidates the old token while activating the new token
    rotate_res = client.post(
        f"/api/v1/events/{eid}/public-lookup/enable",
        headers=headers,
        json={"expected_revision": rev_now},
    )
    assert rotate_res.status_code == 200
    rotated_token = rotate_res.json()["lookup_token"]
    rev_now = rotate_res.json()["revision"]
    assert rotated_token != lookup_token
    assert (
        client.get(
            "/api/v1/public/find",
            params={"token": lookup_token, "guest_name": "Dadi Gayatri"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/api/v1/public/find",
            params={"token": rotated_token, "guest_name": "Dadi Gayatri"},
        ).json()["found"]
        is True
    )

    rev_res = client.post(
        f"/api/v1/events/{eid}/public-lookup/revoke",
        headers=headers,
        json={"expected_revision": rev_now},
    )
    assert rev_res.status_code == 200
    assert (
        client.get(
            "/api/v1/public/find",
            params={"token": rotated_token, "guest_name": "Dadi Gayatri"},
        ).status_code
        == 404
    )


def test_13_dev_auth_strictly_rejected_in_production_and_cognito_jwks_verified(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(ValueError):
        Settings(environment="prod", allow_dev_auth=True)

    prod_settings = Settings(environment="prod", allow_dev_auth=False)
    dev_tok = _forge_dev_token()
    with pytest.raises(AuthError):
        verify_jwt_token(dev_tok, settings=prod_settings)

    cognito_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    cognito_pub = cognito_key.public_key()
    cog_settings = Settings(
        environment="prod",
        allow_dev_auth=False,
        cognito_region="ap-south-1",
        cognito_user_pool_id="ap-south-1_TestPool",
        cognito_client_id="test-spa-client",
    )
    now = datetime.now(timezone.utc)
    cog_token = jwt.encode(
        {
            "sub": "cog-user-123",
            "email": "planner@baithak.in",
            "iss": cog_settings.cognito_issuer(),
            "client_id": "test-spa-client",
            "token_use": "access",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
        },
        cognito_key,
        algorithm="RS256",
        headers={"kid": "cog-kid-1"},
    )

    monkeypatch.setattr(
        "app.core.auth._get_jwks_client",
        lambda _url: SimpleNamespace(
            get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=cognito_pub)
        ),
    )

    verified = verify_jwt_token(cog_token, settings=cog_settings)
    assert verified.sub == "cog-user-123"
    assert verified.email == "planner@baithak.in"

    monkeypatch.setenv("RATE_LIMIT_PUBLIC_PER_MINUTE", "2")
    get_settings.cache_clear()
    for _ in range(2):
        client.get("/api/v1/public/find", params={"token": "abcdef12345678", "guest_name": "Test"})
    limited = client.get(
        "/api/v1/public/find", params={"token": "abcdef12345678", "guest_name": "Test"}
    )
    assert limited.status_code == 429

    # IP-wide throttling (2 * per_minute = 4) blocks token-prefix rotation attacks too
    get_rate_limiter().clear()
    for idx in range(4):
        res_other_tok = client.get(
            "/api/v1/public/find",
            params={"token": f"rand{idx}0000000000", "guest_name": "Test"},
        )
        assert res_other_tok.status_code == 404
    ip_limited = client.get(
        "/api/v1/public/find",
        params={"token": "rand999999999999", "guest_name": "Test"},
    )
    assert ip_limited.status_code == 429


def test_14_public_lookup_cross_event_isolation() -> None:
    headers_a, _ = _register_and_login("alpha@baithak.in")
    headers_b, _ = _register_and_login("beta@baithak.in")

    def _setup(headers: dict[str, str], name: str, guest_name: str, table_name: str) -> str:
        eid = client.post("/api/v1/events", headers=headers, json={"name": name}).json()["id"]
        client.put(
            f"/api/v1/events/{eid}/venue",
            headers=headers,
            json={
                "expected_revision": 1,
                "venue": {
                    "name": f"{name} Venue",
                    "areas": [{"id": "a1", "name": "Hall", "max_capacity": 10}],
                    "tables": [{"id": "t1", "name": table_name, "area_id": "a1", "capacity": 6}],
                },
            },
        )
        client.post(
            f"/api/v1/events/{eid}/households",
            headers=headers,
            json={
                "expected_revision": 2,
                "households": [
                    {"id": "hh1", "name": "HH1", "guests": [{"id": "g1", "full_name": guest_name}]}
                ],
            },
        )
        client.post(f"/api/v1/events/{eid}/solve", headers=headers, json={"seed": 42})
        tok = client.post(
            f"/api/v1/events/{eid}/public-lookup/enable",
            headers=headers,
            json={"expected_revision": 4},
        ).json()["lookup_token"]
        return tok

    tok_a = _setup(headers_a, "Alpha Wedding", "Guest Alpha", "Alpha Table 01")
    _tok_b = _setup(headers_b, "Beta Secret Wedding", "Guest Beta", "Beta Table 01")

    # Token A cannot retrieve Event B's guest or reveal Event B's metadata
    res = client.get("/api/v1/public/find", params={"token": tok_a, "guest_name": "Guest Beta"})
    assert res.status_code == 200
    assert res.json()["found"] is False
    assert res.json()["event_name"] is None
    assert "Beta" not in res.text