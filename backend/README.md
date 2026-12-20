# Baithak Backend (`baithak-backend`)

**Tagline:** *Warm seats for every guest. Distance for every feud.*  
**Event:** Winter Hacks 2026 — WeMakeDevs × AWS Builder Center

Baithak is an explainable, comfort-aware wedding seating optimization backend designed for 150–600+ guests.

It enforces organiser authentication (Amazon Cognito RS256 JWTs in cloud production; explicit local RS256 dev auth for offline development/tests), explicit household integrity, table capacities with wheelchair clearance, step-free access, organiser-defined thermal zones (`warm`, `neutral`, `draughty`), social conflicts, late-RSVP minimal-disruption repair, immutable versioned seating plans, and a privacy-safe public Find-My-Table lookup.

---

## Verification & Deployment Status (Honest Summary)

| Component | Current Status | Notes |
|---|---|---|
| FastAPI Backend & 55 Automated Tests (`pytest`) | **Locally Tested & Verified** | 55/55 passing across 11 test suites (auth, ownership, solver, keep-family-together, repair, cascading delete, DynamoDB mock rollback, Step Functions orchestration) |
| Persistent Storage via `amazon/dynamodb-local` (Docker) | **Locally Tested & Verified** | 7/7 checks passed via `scripts/verify_local_dynamodb.py` + live React ↔ FastAPI CRUD |
| AWS Lambda Linux Package (`sam build --use-container`) | **Built & Locally Verified** | Built all 5 functions (`BaithakApiFunction` + 4 Step Functions workers) in `public.ecr.aws/sam/build-python3.14:latest-x86_64` |
| Local Lambda + API Gateway Simulation (`sam local start-api`) | **Locally Tested & Verified** | Verified `/api/v1/health`, `/auth/*`, and `/events` via `app.lambda_handler.handler` → DynamoDB Local |
| `backend/template.yaml` & `statemachine/solve_parallel.asl.json` | **Template Validated (`sam validate`) & Unit-Tested** | Defines Cognito, HTTP API (with throttling), Lambda, Step Functions parallel multi-seed workflow, DynamoDB (PITR/SSE), and least-privilege IAM. **Not deployed to live AWS Cloud** (intentionally skipped to avoid student billing/payment registration) |
| Amazon Cognito Live User Pool | **Not Deployed to Live AWS** | Verified via RS256 JWKS unit tests (`tests/test_auth.py`); local dev uses `ALLOW_DEV_AUTH=true` |

---

## Architecture Overview

### 1. API Layer — FastAPI + Pydantic v2

**Location:** `app/main.py`, `app/api/`, `app/schemas/`

- Versioned REST API under `/api/v1`.
- Structured JSON error responses (`ErrorResponse` with `error_code`, `message`, `details`).
- CORS support (`CORS_ORIGINS`).
- Optimistic concurrency and revision checks using `expected_revision`.
- Sliding-window rate limiting on `/auth/*` and `/public/find` (IP-wide and per-token-prefix). Note: In multi-instance serverless deployments, this in-memory limiter is per-container only and complements API Gateway edge throttling (`DefaultRouteSettings` in `template.yaml`).
- Interactive OpenAPI documentation available at `/docs`.

### 2. Authentication & Authorization

**Location:** `app/core/auth.py`

- Verifies Amazon Cognito RS256 access tokens using cached JWKS (`PyJWKClient`).
- Validates token signature, issuer (`iss`), expiration (`exp`), token usage (`token_use == "access"`), client ID (`client_id`), and subject (`sub`).
- Enforces event-level ownership through `owner_sub` on every private endpoint (including cascading `DELETE /api/v1/events/{event_id}`).
- Supports explicit local/test RS256 development authentication **only** when `ALLOW_DEV_AUTH=true` and `ENVIRONMENT != "prod"`. Production strictly rejects `ALLOW_DEV_AUTH=true` and `DYNAMODB_ENDPOINT_URL`.

### 3. Four-Stage Optimization Engine & Step Functions Orchestration

**Location:** `app/solver/`, `app/stepfunctions_handlers.py`, `statemachine/solve_parallel.asl.json`

- **Stage A — Preflight Validation (`validator.py`):** Distinguishes `INVALID_INPUT` from `INFEASIBLE`.
- **Stage B — Feasibility Search (`feasible.py`):** MRV + Forward Checking + Backtracking with strict time budget (`TIMEOUT` vs. `INFEASIBLE`). Enforces `KEEP_FAMILY_TOGETHER`, `KEEP_HOUSEHOLD_TOGETHER`, `KEEP_TOGETHER`, `COMPANION_REQUIRED`, and `SEPARATE` via Union-Find without auto-merging `familyGroup` strings.
- **Stage C — Seating Optimization (`annealer.py`):** Seeded Simulated Annealing optimizing warmth, heater proximity, VIP stage proximity, social cohesion, table balance, and keep-apart distance while preserving all hard constraints.
- **Stage D — Independent Verification (`validator.py`):** Independently checks all hard constraints; only plans with zero violations receive `VALID`.
- **Cloud Parallel Multi-Seed Orchestration (`solve_parallel.asl.json`):** In deployed AWS environments (`STEP_FUNCTIONS_STATE_MACHINE_ARN` set), `/solve` triggers a Step Functions `Map` workflow across 4 deterministic seeds (`base_seed + [0, 101, 211, 307]`), independently re-validates the top candidate before persisting one immutable plan version, and cleans up temporary candidate items. Local `uvicorn` runs use FastAPI `BackgroundTasks` and are not equivalent to Step Functions.

### 4. Late RSVP Repair

**Location:** `app/solver/repair.py`, `app/services/planning_service.py`

- Supports dry-run preview (`apply: false` returns `new_plan` without mutating stored versions) and committed repair (`apply: true`).
- Minimizes households moved and importance-weighted disruption while preserving prior immutable versions.

### 5. Dual Persistence Architecture

**Location:** `app/repositories/`

- **InMemoryEventRepository (`memory.py`):** Fast local dev and automated unit tests without Docker or AWS.
- **DynamoDBEventRepository (`dynamodb.py`):** Single-table `PK`/`SK` design supporting both AWS DynamoDB and local `amazon/dynamodb-local` (`DYNAMODB_ENDPOINT_URL`). Uses atomic `transact_write_items` (`≤ 90` items), `SET`/`REMOVE` update expressions, retry-safe cascading `delete_event` (indexes/tokens revoked first, `META` deleted last), and staged `BATCH#` imports with rollback & idempotent `import_id` retries (`> 90` items).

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
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### Mode A — Fast Local Development (In-Memory)

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
$env:ENVIRONMENT="local"
$env:ALLOW_DEV_AUTH="true"
$env:STORAGE_BACKEND="memory"
uvicorn app.main:app --reload --port 8000
```

### Mode B — Persistent Local DynamoDB (`amazon/dynamodb-local` in Docker)

Start persistent DynamoDB Local on port 8001 (one-time container creation):

```powershell
docker run -d --name baithak-dynamodb-local -u root -p 8001:8000 -v baithak_dynamodb_data:/data amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -sharedDb -dbPath /data -disableTelemetry
```

On future reboots, just run:

```powershell
docker start baithak-dynamodb-local
```

Start FastAPI connected to DynamoDB Local:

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

Verify DynamoDB Local persistence directly:

```powershell
python scripts\verify_local_dynamodb.py
```

### Mode C — Local AWS Lambda + API Gateway Simulation (SAM CLI)

Copy the safe local environment template and build the Linux Python 3.14 Lambda artifact:

```powershell
cd C:\dev\baithak\backend
Copy-Item local_env.example.json local_env.json
sam validate --template-file template.yaml
sam build --use-container
```

Run the local API Gateway + Lambda container on port 8002 (with `STEP_FUNCTIONS_STATE_MACHINE_ARN=""` in `local_env.json` so `/solve` executes inline without needing a live AWS Step Functions service):

```powershell
sam local start-api --port 8002 --env-vars local_env.json --warm-containers EAGER
```

**Note:** Local development uses explicit RS256 dev auth (`ALLOW_DEV_AUTH=true`) because DynamoDB Local and SAM Local do not emulate Amazon Cognito User Pools.

---

## Measured Benchmark Results

**Benchmark environment:** Python 3.14.2 | Windows 11 | Seed: 42 | Runs: 3

**Demo vs. Benchmark Clarification:** The interactive seeded frontend demo (Meera & Kabir, 32 guests / 8 tables; Ananya & Dev, 8 guests / 4 tables) is sized for clear visual floorplan walkthroughs. Scale performance is measured separately using `scripts/benchmark_scale.py`.

Reproduce with:

```powershell
python scripts\benchmark_scale.py --seed 42
```

### 1. 400-Guest Scale Benchmark

**Dataset:** 400 total guests (382 attending), 100 households, 40 tables (424 total seats)

| Solver Stage | Status | Hard Violations | Unassigned | Soft Score | Keep-Apart Distance | Runtime |
|---|---|---:|---:|---:|---:|---:|
| Baseline (Feasible MRV Only) | VALID | 0 | 0 | 3391.47 | 139.5 | 82.17 ms |
| Baithak Optimizer (MRV + Simulated Annealing) | VALID | 0 | 0 | 3594.603 | 229.5 | 147.65 ms |

Determinism verified across 3 runs (seed=42): `identical=True` (runtimes: 147.65 ms, 165.95 ms, 185.19 ms).

### 2. Challenging Tight-Capacity Forced-Move Repair Benchmark

**Scenario:** All warm, step-free tables have ≤ 2 open seats. Adding a 6-unit cold-sensitive wheelchair VIP household forces relocating one lower-importance household while keeping VIPs and unaffected tables intact.

| Metric | Measured Result |
|---|---|
| Previous Plan Valid | True |
| New Plan Valid | True (`VALID`) |
| Hard Violations | 5 → 0 |
| Households Moved | 1 (5 guests) |
| Unchanged Households | 4 |
| Soft Score | 237.8 → 229.4 |
| Disruption Score | 2.0 |
| Runtime | 11.53 ms |
| Version Immutability | v1 preserved; v2 references v1 via `parent_plan_id` |
| Repair Determinism (3 runs, seed=42) | `identical=True` |

---

## REST API Endpoint Reference

**API Base Path:** `/api/v1`

| Access Level | Method | Endpoint | Description |
|---|---|---|---|
| Public | GET | `/api/v1/health` | Service health and storage mode |
| Public (Rate-Limited) | POST | `/api/v1/auth/register` | Organiser registration |
| Public (Rate-Limited) | POST | `/api/v1/auth/login` | Organiser sign-in |
| Public (Rate-Limited) | POST | `/api/v1/auth/confirm` | Registration confirmation |
| Authenticated | POST / GET | `/api/v1/auth/logout`, `/api/v1/auth/me` | Sign-out and verified identity |
| Public (Token + Rate-Limited) | GET | `/api/v1/public/find?token=...&guest_name=...` | Privacy-safe table and area lookup (event_name, guest_name, table_name, area_name only) |
| Owner Only | POST / GET / DELETE | `/api/v1/events`, `/api/v1/events/{eventId}` | Event CRUD & cascading deletion scoped to `owner_sub` |
| Owner Only | PUT | `/api/v1/events/{eventId}/venue` | Venue areas, tables, and zones (`expected_revision`) |
| Owner Only | POST / GET / PATCH | `/api/v1/events/{eventId}/households` | Household and guest management |
| Owner Only | POST | `/api/v1/events/{eventId}/households/import-csv` | CSV household import |
| Owner Only | DELETE | `/api/v1/events/{eventId}/guests/{guestId}` | Delete guest (`expected_revision`) |
| Owner Only | POST / GET / PATCH / DELETE | `/api/v1/events/{eventId}/rules` | Hard and soft seating rules |
| Owner Only | POST / GET | `/api/v1/events/{eventId}/solve`, `/api/v1/jobs/{jobId}` | Async solve job (202 + polling; Step Functions in cloud) |
| Owner Only | POST | `/api/v1/events/{eventId}/validate-placement` | Authoritative manual placement & swap constraint validation |
| Owner Only | POST | `/api/v1/events/{eventId}/repair` | Minimal-disruption late RSVP repair |
| Owner Only | GET / POST | `/api/v1/events/{eventId}/plans`, `/restore`, `/diff` | Immutable plan versions, restore & diff |
| Owner Only | POST | `/api/v1/events/{eventId}/public-lookup/enable\|revoke` | Enable, rotate, or revoke public guest lookup token |

---

## Future AWS Cloud Deployment (`template.yaml`)

`template.yaml` defines:

- Amazon API Gateway HTTP API (`BaithakHttpApi`, with edge throttling & CORS)
- AWS Lambda (`BaithakApiFunction` + 4 Step Functions worker functions, `python3.14`)
- AWS Step Functions (`BaithakSolverStateMachine`, parallel 4-seed Map orchestration)
- Amazon DynamoDB (`BaithakEventsTable`, PAY_PER_REQUEST, PITR & SSE enabled)
- Amazon Cognito User Pool & App Client (`BaithakUserPool`, `BaithakUserPoolClient`)
- Amazon CloudWatch Logs (`BaithakApiLogGroup`, `BaithakStateMachineLogGroup`, 14-day retention)

Live AWS Cloud deployment was intentionally not performed for this hackathon submission (to avoid student payment/billing registration).

If deploying later with an AWS account:

```powershell
cd C:\dev\baithak\backend
sam build --use-container
sam deploy --guided --parameter-overrides AllowedOrigin=https://your-frontend-domain.com
```

---

**Baithak — Warm seats for every guest. Distance for every feud.**