# Baithak Backend (`baithak-backend`)

**Tagline:** *Warm seats for every guest. Distance for every feud.*  
**Event:** Winter Hacks 2026 — WeMakeDevs × AWS Builder Center

Baithak is an explainable, comfort-aware wedding seating optimization backend designed for 150–600+ guests.

It enforces organiser authentication (Amazon Cognito RS256 JWTs in cloud production; explicit local RS256 dev auth for offline development/tests), explicit household integrity, table capacities with wheelchair clearance, step-free access, organiser-defined thermal zones (`warm`, `neutral`, `draughty`), social conflicts, late-RSVP minimal-disruption repair, immutable versioned seating plans, and a privacy-safe public Find-My-Table lookup.

---

## Verification & Deployment Status (Honest Summary)

| Component | Current Status | Notes |
|---|---|---|
| FastAPI Backend & 40 Automated Tests (`pytest`) | **Locally Tested & Verified** | 40/40 passing (auth, ownership, solver, keep-family-together, repair, DynamoDB mock rollback) |
| Persistent Storage via `amazon/dynamodb-local` (Docker) | **Locally Tested & Verified** | 7/7 checks via `scripts/verify_local_dynamodb.py` + live React ↔ FastAPI CRUD |
| AWS Lambda Linux Package (`sam build --use-container`) | **Built & Locally Verified** | Built in `public.ecr.aws/sam/build-python3.14:latest-x86_64` |
| Local Lambda + API Gateway Simulation (`sam local start-api`) | **Locally Tested & Verified** | Verified `/api/v1/health`, `/auth/*`, and `/events` via `app.lambda_handler.handler` → DynamoDB Local |
| `backend/template.yaml` (Cognito, API Gateway, Lambda, DynamoDB) | **Template Validated (`sam validate`)** | Ready for future `sam deploy`; **not yet deployed to live AWS cloud** |
| Amazon Cognito Live User Pool | **Not Yet Deployed to AWS** | Verified via RS256 JWKS unit tests (`tests/test_auth.py`); local dev uses `ALLOW_DEV_AUTH=true` |

---

## Architecture Overview

### 1. API Layer — FastAPI + Pydantic v2

**Location:** `app/main.py`, `app/api/`, `app/schemas/`

- Versioned REST API under `/api/v1`.
- Structured JSON error responses (`ErrorResponse` with `error_code`, `message`, `details`).
- CORS support (`CORS_ORIGINS`).
- Optimistic concurrency and revision checks using `expected_revision`.
- Sliding-window rate limiting on auth and public lookup endpoints.
- Interactive OpenAPI documentation available at `/docs`.

### 2. Authentication & Authorization

**Location:** `app/core/auth.py`

- Verifies Amazon Cognito RS256 access tokens using cached JWKS (`PyJWKClient`).
- Validates token signature, issuer (`iss`), expiration (`exp`), token usage (`token_use == "access"`), client ID (`client_id`), and subject (`sub`).
- Enforces event-level ownership through `owner_sub` on every private endpoint.
- Supports explicit local/test RS256 development authentication **only** when `ALLOW_DEV_AUTH=true` and `ENVIRONMENT != "prod"`. Production strictly rejects `ALLOW_DEV_AUTH=true` and `DYNAMODB_ENDPOINT_URL`.

### 3. Four-Stage Optimization Engine

**Location:** `app/solver/`

- **Stage A — Preflight Validation (`validator.py`):** Distinguishes `INVALID_INPUT` from `INFEASIBLE`.
- **Stage B — Feasibility Search (`feasible.py`):** MRV + Forward Checking + Backtracking with strict time budget (`TIMEOUT` vs `INFEASIBLE`). Enforces `KEEP_FAMILY_TOGETHER`, `KEEP_HOUSEHOLD_TOGETHER`, `KEEP_TOGETHER`, `COMPANION_REQUIRED`, and `SEPARATE` via Union-Find without auto-merging `familyGroup` strings.
- **Stage C — Seating Optimization (`annealer.py`):** Seeded Simulated Annealing optimizing warmth, heater proximity, VIP stage proximity, social cohesion, table balance, and keep-apart distance while preserving all hard constraints.
- **Stage D — Independent Verification (`validator.py`):** Independently checks all hard constraints; only plans with zero violations receive `VALID`.

### 4. Late RSVP Repair

**Location:** `app/solver/repair.py`, `app/services/planning_service.py`

- Supports dry-run preview (`apply: false` returns `new_plan` without mutating stored versions) and committed repair (`apply: true`).
- Minimizes households moved and importance-weighted disruption while preserving prior immutable versions.

### 5. Dual Persistence Architecture

**Location:** `app/repositories/`

- **InMemoryEventRepository (`memory.py`):** Fast local dev and automated unit tests without Docker or AWS.
- **DynamoDBEventRepository (`dynamodb.py`):** Single-table `PK`/`SK` design supporting both AWS DynamoDB and local `amazon/dynamodb-local` (`DYNAMODB_ENDPOINT_URL`). Uses atomic `transact_write_items` (`≤ 90` items), `SET`/`REMOVE` update expressions, and staged `BATCH#` imports with rollback & idempotent `import_id` retries (`> 90` items).

---

## Local Setup & Running Modes

### Prerequisites

- Python 3.12+ (tested on Python 3.14.2)
- PowerShell (Windows)
- Docker Desktop (for persistent DynamoDB Local & SAM local Lambda simulation)
- AWS SAM CLI (for `sam validate`, `sam build --use-container`, `sam local start-api`)

### Initial Python Setup

```powershell
cd C:\dev\baithak\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### Mode A — Fast Local Development (In-Memory)

PowerShell:

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
$env:ENVIRONMENT="local"
$env:ALLOW_DEV_AUTH="true"
$env:STORAGE_BACKEND="memory"
uvicorn app.main:app --reload --port 8000
```

### Mode B — Persistent Local DynamoDB (amazon/dynamodb-local in Docker)

1. Start persistent DynamoDB Local on port 8001 (one-time container creation):

PowerShell:

```powershell
docker run -d --name baithak-dynamodb-local -u root -p 8001:8000 -v baithak_dynamodb_data:/data amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -sharedDb -dbPath /data -disableTelemetry
```

*(On future reboots, just run `docker start baithak-dynamodb-local`.)*

2. Start FastAPI connected to DynamoDB Local:

PowerShell:

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
$env:ENVIRONMENT="local"
$env:ALLOW_DEV_AUTH="true"
$env:STORAGE_BACKEND="dynamodb"
$env:DYNAMODB_TABLE_NAME="baithak-events-local"
$env:DYNAMODB_ENDPOINT_URL="http://127.0.0.1:8001"
uvicorn app.main:app --reload --port 8000
```

3. Verify DynamoDB Local persistence directly:

```powershell
python scripts\verify_local_dynamodb.py
```

### Mode C — Local AWS Lambda + API Gateway Simulation (SAM CLI)

1. Build the Linux python3.14 Lambda artifact:

PowerShell:

```powershell
cd C:\dev\baithak\backend
sam validate
sam build --use-container
```

2. Run the local API Gateway + Lambda container on port 8002 (using a local-only `local_env.json` with `ENVIRONMENT="local"`, `ALLOW_DEV_AUTH="true"`, `STORAGE_BACKEND="dynamodb"`, and `DYNAMODB_ENDPOINT_URL="http://host.docker.internal:8001"`):

```powershell
sam local start-api --port 8002 --env-vars local_env.json --warm-containers EAGER
```

*Note: Local development uses explicit RS256 dev auth (`ALLOW_DEV_AUTH=true`) because DynamoDB Local and LocalStack Community do not emulate Amazon Cognito User Pools.*

---

## Measured Benchmark Results

**Benchmark environment:** Python 3.14.2 | Windows 11 | Seed: 42

Reproduce with:

```powershell
python scripts\benchmark_scale.py --seed 42
```

### 1. 400-Guest Scale Benchmark

**Dataset:** 400 total guests (382 attending), 100 households, 40 tables (424 total seats)

| **Solver Stage** | **Status** | **Hard Violations** | **Unassigned** | **Soft Score** | **Keep-Apart Distance** | **Runtime** |
|---|---|---|---|---|---|---|
| Baseline (Feasible MRV Only) | VALID | 0 | 0 | 3836.066 | 570.096 | 70.46 ms |
| Baithak Optimizer (MRV + Simulated Annealing) | VALID | 0 | 0 | 3943.344 | 590.368 | 126.79 ms |

### 2. Challenging Tight-Capacity Forced-Move Repair Benchmark

**Scenario:** All warm, step-free tables have ≤ 2 open seats. Adding a 6-unit cold-sensitive wheelchair VIP household forces relocating one lower-importance household while keeping VIPs and unaffected tables intact.

| **Metric** | **Measured Result** |
|---|---|
| Previous Plan Valid | True |
| New Plan Valid | True (VALID) |
| Hard Violations | 5 -> 0 |
| Households Moved | 1 (5 guests) |
| Unchanged Households | 4 |
| Soft Score | 237.8 -> 229.4 |
| Disruption Score | 2.0 |
| Runtime | 3.35 ms |
| Version Immutability | v1 preserved; v2 references v1 via parent_plan_id |

---

## REST API Endpoint Reference

**API Base Path:** `/api/v1`

| **Access Level** | **Method** | **Endpoint** | **Description** |
|---|---|---|---|
| Public | GET | `/api/v1/health` | Service health and storage mode |
| Public (Rate-Limited) | POST | `/api/v1/auth/register` | Organiser registration |
| Public (Rate-Limited) | POST | `/api/v1/auth/login` | Organiser sign-in |
| Public (Rate-Limited) | POST | `/api/v1/auth/confirm` | Registration confirmation |
| Authenticated | POST / GET | `/api/v1/auth/logout`, `/api/v1/auth/me` | Sign-out and verified identity |
| Public (Token + Rate-Limited) | GET | `/api/v1/public/find?token=...&guest_name=...` | Privacy-safe table and area lookup |
| Owner Only | POST / GET | `/api/v1/events`, `/api/v1/events/{eventId}` | Event CRUD scoped to owner_sub |
| Owner Only | PUT | `/api/v1/events/{eventId}/venue` | Venue areas, tables, and zones (expected_revision) |
| Owner Only | POST / GET / PATCH | `/api/v1/events/{eventId}/households` | Household and guest management |
| Owner Only | POST | `/api/v1/events/{eventId}/households/import-csv` | CSV household import |
| Owner Only | DELETE | `/api/v1/events/{eventId}/guests/{guestId}` | Delete guest (expected_revision) |
| Owner Only | POST / GET / PATCH / DELETE | `/api/v1/events/{eventId}/rules` | Hard and soft seating rules |
| Owner Only | POST / GET | `/api/v1/events/{eventId}/solve`, `/api/v1/jobs/{jobId}` | Async solve job (202 + polling) |
| Owner Only | POST | `/api/v1/events/{eventId}/repair` | Minimal-disruption late RSVP repair |
| Owner Only | GET / POST | `/api/v1/events/{eventId}/plans`, `/restore`, `/diff` | Immutable plan versions, restore & diff |
| Owner Only | POST | `/api/v1/events/{eventId}/public-lookup/enable\|revoke` | Enable or revoke public guest lookup token |

---

## Future AWS Cloud Deployment (template.yaml)

`template.yaml` defines:

- **Amazon API Gateway HTTP API** (BaithakHttpApi)
- **AWS Lambda** (BaithakApiFunction, python3.14, Mangum handler)
- **Amazon DynamoDB** (BaithakEventsTable, PAY_PER_REQUEST)
- **Amazon Cognito User Pool & App Client** (BaithakUserPool, BaithakUserPoolClient)
- **Amazon CloudWatch Logs** (BaithakApiLogGroup, 14-day retention)

When an AWS account is available, deploy with:

```powershell
sam build --use-container
sam deploy --guided
```

---

**Baithak — Warm seats for every guest. Distance for every feud.**