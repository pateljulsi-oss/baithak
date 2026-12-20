# BAITHAK — Explainable, Comfort-Aware Wedding Seating Platform

**Tagline:** *Warm seats for every guest. Distance for every feud.*  
**Hackathon:** Winter Hacks 2026 — WeMakeDevs × AWS Builder Center  
**Track Idea:** Shaadi Seating Solver  
**Repository:** https://github.com/pateljulsi-oss/baithak

BAITHAK is a full-stack wedding seating optimization and floorplan studio built for multi-family Indian celebrations (150–600+ guests). It helps wedding planners configure heritage venues, paint thermal comfort zones, manage explicit family households, enforce strict accessibility and separation constraints, run deterministic optimization, preview minimal-disruption late-RSVP repairs, and share privacy-safe table lookup links.

---

## Problem Statement

Indian wedding banquets are complex social and logistical puzzles. Seating 150–600+ guests across open courtyards, covered pavilions, and stepped terraces requires balancing:

- **Guest Comfort & Accessibility:** Keeping elders and cold-sensitive guests out of draughty zones, guaranteeing step-free access, and reserving 2-unit wheelchair clearance per wheelchair guest.
- **Family & Social Harmony:** Keeping explicit households intact without accidentally merging distant relatives who share a surname, while enforcing strict separation rules.
- **Late-Minute Changes:** Incorporating late RSVPs, declines, and rule updates without scrambling previously settled VIP tables.
- **Guest Privacy:** Allowing guests to find their assigned table without exposing full guest lists, dietary notes, or organiser data.

---

## Key Differentiators

1. **Zero-Violation Hard Constraint Guarantee:** Unlike generic scoring-only tools, Baithak separates **Hard Constraints** (capacity, wheelchair clearance, step-free access, cold-sensitive thermal safety, explicit household integrity, pinned placements, and required separation/togetherness rules) from **Soft Preferences**. Every plan is independently verified post-solve (`validate_plan`); only plans with zero hard violations receive `VALID`.
2. **Explicit Household Integrity (No Surname Auto-Merging):** Guests sharing a `familyGroup` label are never silently merged into a single oversized group; explicit `Household` entities control integrity.
3. **Transparent Soft Score & Placement Explanations:** Displays an 8-part soft optimization breakdown (`Thermal Comfort`, `Heater Proximity`, `VIP & Stage`, `Social Cohesion`, `Preferred Area`, `Keep-Apart Distance`, `Table Balance`, `Disruption Penalty`) and per-household placement explanations.
4. **Minimal-Disruption Late-RSVP Repair:** Compares old vs. updated assignments side-by-side (`apply: false` preview before committing), minimizing moved households and importance-weighted disruption.
5. **Dual Persistence & AWS-Oriented Architecture:** Runs offline in-memory, with persistent local Docker DynamoDB (`amazon/dynamodb-local`), or via AWS SAM (`API Gateway` + `Lambda` + `Step Functions` + `DynamoDB` + `Cognito`).

---

## Features

- **Editorial Dashboard & Multi-Celebration Switcher:** Manage multiple weddings, inspect area occupancy, thermal distribution, and planner activity.
- **Venue Editor & 8×5 Thermal Zone Painter:** Configure areas, tables, step-free flags, wheelchair capacities, and paint `warm`, `neutral`, and `draughty` microclimate zones.
- **Guest Directory & RFC-4180 CSV Import:** Search/filter guests, inspect households, preview/validate CSV imports with duplicate detection, and manage RSVPs.
- **Rules, Pins & Weighted Preferences:** Build hard/soft rules, pin households or guests to tables, and tune soft weights inline (`0–100`).
- **4-Stage Optimization Engine & Multi-Seed Step Functions Workflow:**
  - *Stage A:* Preflight checks distinguishing `INVALID_INPUT` from `INFEASIBLE`.
  - *Stage B:* Deterministic Union-Find + MRV + Forward Checking + Backtracking with strict `TIMEOUT` vs `INFEASIBLE` separation.
  - *Stage C:* Seeded Simulated Annealing over soft objectives.
  - *Stage D:* Independent post-solve hard-constraint validator.
  - *Cloud Orchestration (`statemachine/solve_parallel.asl.json`):* Parallel `Map` execution across 4 deterministic seeds (`base_seed + [0, 101, 211, 307]`), selecting the highest-scoring valid plan after independent hard-constraint verification.
- **Interactive Seating Plan & Placement Guard:** Desktop drag-and-drop, touch Tap-to-Seat, seat locking, and seat swaps guarded locally and server-side (`POST /events/{id}/validate-placement`).
- **Immutable Version History & Repair Mode:** Inspect snapshots, diff versions, restore prior valid plans, and preview/apply repairs.
- **Share, Print & Privacy-Safe Public Lookup:** Print-ready banquet binder, CSV/JSON exports, and revocable token-based `GET /api/v1/public/find` returning only `event_name`, `guest_name`, `table_name`, and `area_name`.
- **Owner-Authorized Deletion:** Organiser-confirmed cascading `DELETE /api/v1/events/{id}` removing events, guests, rules, plan versions, jobs, and revoking public lookup tokens.

---

## Technology Stack

- **Frontend:** React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Lucide Icons, Vitest + React Testing Library + jsdom.
- **Backend:** Python 3.12+ (tested on 3.14.2), FastAPI, Pydantic v2, Pydantic Settings, PyJWT (`RS256` + JWKS), Boto3, Mangum, Pytest.
- **Persistence & Auth:** In-memory store (unit/fast dev) and single-table DynamoDB (`PK`/`SK` with atomic `transact_write_items` and staged `BATCH#` imports); Amazon Cognito User Pools (cloud) / local RS256 dev auth (`ALLOW_DEV_AUTH=true` in local dev only).
- **AWS Infrastructure (SAM):** API Gateway HTTP API v2 (with edge throttling), AWS Lambda (`python3.14`), AWS Step Functions (`Map` parallel multi-seed state machine), DynamoDB (`PAY_PER_REQUEST`, PITR, SSE), Cognito User Pool & App Client, CloudWatch Logs.

---

## Architecture Diagram

```text
+-------------------------------------------------------------------+
|  React 19 + TypeScript SPA (Vite :3000)                           |
|  Pages: Overview, Venue, Guests, Rules, Solver, Plan, Repair,     |
|         Export & Public Find-My-Table                             |
|  Adapters: HttpAdapters (/api/v1 + Bearer JWT) | LocalAdapters    |
+---------------------------------+---------------------------------+
                                  | HTTPS / REST JSON
                                  v
+-------------------------------------------------------------------+
|  API Gateway HTTP API (Edge Throttling + CORS)                    |
|  --> FastAPI + Mangum (Local Uvicorn :8000 | SAM Local :8002 |    |
|      AWS Lambda python3.14)                                       |
|                                                                   |
|  [Auth & Ownership]  Cognito RS256 JWKS (prod) / Dev RS256 (local)|
|  [Async Solve]       AWS Step Functions Parallel Multi-Seed       |
|                      Workflow (Cloud) | BackgroundTasks (Local)   |
|  [Repair & Versions] Minimal-disruption repair + immutable plans  |
|  [Public Lookup]     Hashed revocable token + IP/prefix limiter   |
+----------------+----------------------------------+---------------+
                 | StartExecution (Cloud)           | Boto3 PK/SK
                 v                                  v
+----------------------------------+  +-----------------------------+
| AWS Step Functions (ASL Map x4)  |  | Persistence Layer           |
| PrepareSeeds -> 4x SeedWorker -> |  | - Local: Memory / Docker    |
| FinalizeBestPlan (Validate+Save) |  |   DynamoDB Local (:8001)    |
| Catch/Retry -> MarkJobFailed     |  | - Cloud: AWS DynamoDB       |
+----------------------------------+  +-----------------------------+
```

---

## Repository Structure

```text
baithak/
├── .env.example                       # Frontend env template
├── .gitignore                         # Ignores secrets, venvs, node_modules, dist, SAM artifacts
├── index.html, package.json, tsconfig.json, vite.config.ts, vitest.config.ts
├── README.md
├── src/
│   ├── App.tsx, index.css, main.tsx
│   ├── components/                    # Auth modal, CSV import, TopHeader, UI primitives, VersionHistory
│   ├── context/BaithakContext.tsx     # Workspace state, optimistic revision queue, auth & deleteWedding
│   ├── data/seedData.ts               # Curated 32-guest & 8-guest interactive UI demos
│   ├── engine/                        # Local solver, placement/swap validators & tests
│   ├── pages/                         # 8 workspace pages
│   ├── services/                      # Contracts, mappers, HTTP & local adapters + tests
│   ├── test/                          # Vitest setup & workspace integration tests
│   ├── types/baithak.ts
│   └── utils/csvGuestImport.ts
└── backend/
    ├── API_INTEGRATION_GUIDE.md, README.md, pyproject.toml, requirements.txt
    ├── local_env.example.json         # Safe template for SAM local env vars
    ├── template.yaml                  # AWS SAM template (API GW, Lambdas, Step Functions, DynamoDB, Cognito)
    ├── statemachine/
    │   └── solve_parallel.asl.json    # Step Functions parallel multi-seed ASL state machine
    ├── app/
    │   ├── main.py, config.py, lambda_handler.py, stepfunctions_handlers.py
    │   ├── api/{auth,events,planning}.py
    │   ├── core/auth.py
    │   ├── domain/{enums,event,guest,plan,rule,venue}.py
    │   ├── repositories/{base,memory,dynamodb,factory}.py
    │   ├── schemas/{events,planning}.py
    │   ├── services/{event_service,planning_service}.py
    │   ├── solver/{annealer,constraints,engine,feasible,repair,validator}.py
    │   └── utils/rate_limit.py
    ├── scripts/{benchmark_scale.py,verify_local_dynamodb.py}
    └── tests/                         # 11 backend pytest suites (55 tests)
```

---

## Prerequisites

### Required for Local Development

- **Node.js** (v22.12+ recommended, or v20+) & npm: https://nodejs.org/
- **Python 3.12+** (tested on Python 3.14.2): https://www.python.org/downloads/

### Optional (Persistent Local DB, SAM Simulation & Future Cloud Deployment)

- **Docker Desktop** (for `amazon/dynamodb-local` and `sam build --use-container` / `sam local start-api`): https://www.docker.com/products/docker-desktop/
- **AWS SAM CLI** (for `sam validate`, container builds, and local Lambda simulation): https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html
- **AWS CLI v2** (only needed later if deploying to an AWS account): https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html

No AWS account or cloud billing registration is required to run the frontend, backend, automated tests, benchmarks, or DynamoDB Local on your machine.

---

## Backend Setup (PowerShell)

```powershell
cd C:\dev\baithak\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

---

## DynamoDB Local Setup (Docker Desktop)

Ensure Docker Desktop is running.

Create and start the persistent DynamoDB Local container on host port `8001` (one-time setup):

```powershell
docker run -d --name baithak-dynamodb-local -u root -p 8001:8000 -v baithak_dynamodb_data:/data amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -sharedDb -dbPath /data -disableTelemetry
```

On subsequent reboots, start the existing container:

```powershell
docker start baithak-dynamodb-local
```

Verify single-table initialization (`baithak-local-verify`), optimistic concurrency, plan immutability, repair, and staged bulk imports:

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
python scripts\verify_local_dynamodb.py
```

`DynamoDBEventRepository` automatically creates the PK/SK table if missing when `DYNAMODB_ENDPOINT_URL` is set, and persists data inside the `baithak_dynamodb_data` Docker volume across restarts.

---

## Local Environment Configuration

### Frontend (`.env.local`)

Copy `.env.example` to `.env.local` in `C:\dev\baithak`:

```powershell
cd C:\dev\baithak
Copy-Item .env.example .env.local
```

Set:

```env
VITE_BAITHAK_API_BASE_URL=http://127.0.0.1:8000/api/v1
```

to connect React to FastAPI.

Leave `VITE_BAITHAK_API_BASE_URL` empty (or delete `.env.local`) to run the frontend in standalone browser-local mode.

### Backend (`backend/local_env.json` for SAM Local)

Copy the safe template before running SAM Local:

```powershell
cd C:\dev\baithak\backend
Copy-Item local_env.example.json local_env.json
```

**Security:** `.env.local` and `backend/local_env.json` are excluded in `.gitignore`. Never commit real credentials or tokens.

---

## Authentication Configuration

**Local Development:** Uses explicit local RS256 development JWTs (`ENVIRONMENT="local"`, `ALLOW_DEV_AUTH="true"`). Organisers can register and sign in via the Sign In button in the top header (`POST /api/v1/auth/register`, `POST /api/v1/auth/login`) without AWS Cognito.

**Production (`ENVIRONMENT="prod"`):** `app/config.py` strictly rejects `ALLOW_DEV_AUTH=true` and `DYNAMODB_ENDPOINT_URL`. Cloud deployments verify Amazon Cognito User Pool RS256 access tokens via JWKS (`sub`, `iss`, `exp`, `token_use == "access"`, `client_id`).

---

## Frontend Setup & Commands

```powershell
cd C:\dev\baithak
npm install
npm run lint      # TypeScript check (tsc --noEmit)
npm run test      # Vitest + React Testing Library unit & integration suite (15 tests)
npm run build     # Production Vite bundle -> dist/
npm run dev       # Dev server on http://localhost:3000
```

---

## Two-Terminal Quick Start (Live Full-Stack)

### Terminal 1 — Backend (FastAPI + DynamoDB Local on :8000)

If you prefer fast non-persistent in-memory mode instead of Docker, set `$env:STORAGE_BACKEND="memory"` and omit `DYNAMODB_*` variables.

```powershell
docker start baithak-dynamodb-local
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1

$env:ENVIRONMENT="local"
$env:ALLOW_DEV_AUTH="true"
$env:STORAGE_BACKEND="dynamodb"
$env:DYNAMODB_TABLE_NAME="baithak-events-local"
$env:DYNAMODB_ENDPOINT_URL="http://127.0.0.1:8001"

uvicorn app.main:app --reload --port 8000
```

- **Health check:** http://127.0.0.1:8000/api/v1/health
- **OpenAPI docs:** http://127.0.0.1:8000/docs

### Terminal 2 — Frontend (React + Vite on :3000)

```powershell
cd C:\dev\baithak
npm run dev
```

**App URL:** http://localhost:3000

Click **Sign In** in the top-right header, register an organiser account, sign in, and create/edit celebrations synced with DynamoDB Local.

---

## API Endpoint Overview (`/api/v1`)

| Access | Method & Path | Purpose |
|---|---|---|
| Public | `GET /api/v1/health` | Service health & active storage backend |
| Public (Rate-Limited) | `POST /api/v1/auth/register`, `/confirm`, `/login` | Organiser registration & Bearer token login |
| Authenticated | `POST /api/v1/auth/logout`, `GET /api/v1/auth/me` | Session sign-out & verified identity |
| Public (Token + Rate-Limited) | `GET /api/v1/public/find?token=...&guest_name=...` | Privacy-safe guest lookup (`event_name`, `guest_name`, `table_name`, `area_name` only) |
| Owner Only | `POST/GET /api/v1/events`, `GET/DELETE /api/v1/events/{event_id}` | Event CRUD & cascading delete (`owner_sub` verified) |
| Owner Only | `PUT /api/v1/events/{event_id}/venue` | Venue areas, tables, and 8×5 zones (`expected_revision`) |
| Owner Only | `POST/GET/PATCH /api/v1/events/{event_id}/households`, `/import-csv`, `DELETE .../guests/{guest_id}` | Explicit household & guest management |
| Owner Only | `POST/GET/PATCH/DELETE /api/v1/events/{event_id}/rules` | Hard & soft seating rules |
| Owner Only | `POST/GET /api/v1/events/{event_id}/solve`, `GET /api/v1/jobs/{job_id}` | Async solve job (HTTP 202 + polling; Step Functions in cloud) |
| Owner Only | `POST /api/v1/events/{event_id}/validate-placement` | Authoritative manual placement/swap validation |
| Owner Only | `POST /api/v1/events/{event_id}/repair` | Minimal-disruption late-RSVP repair (preview or apply) |
| Owner Only | `GET /api/v1/events/{event_id}/plans`, `GET .../plans/{plan_id}`, `POST .../restore`, `GET .../diff/{b}` | Immutable plan versions, restore & diff |
| Owner Only | `POST /api/v1/events/{event_id}/public-lookup/enable\|revoke` | Generate/rotate/revoke Find-My-Table token |

---

## Test & Benchmark Instructions

### Automated Tests

**Backend (55 pytest tests across 11 suites):**

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
python -m pytest -q
```

**Frontend (15 Vitest tests across 3 suites + TypeScript check):**

```powershell
cd C:\dev\baithak
npm run lint
npm run test
```

### Scale & Repair Benchmark (Seed = 42)

**Demo vs. Benchmark Note:** The interactive seeded frontend workspace (Meera & Kabir, 32 guests / 8 tables; Ananya & Dev, 8 guests / 4 tables) is a curated visual walkthrough dataset. Large-scale 400-guest optimization is verified separately via `backend/scripts/benchmark_scale.py`.

```powershell
cd C:\dev\baithak\backend
.\.venv\Scripts\Activate.ps1
python scripts\benchmark_scale.py --seed 42
```

**Measured local benchmark results** (Python 3.14.2, Windows 11, `--seed 42`, 3 deterministic runs):

**400-Guest Scale** (382 attending, 100 households, 40 tables / 424 seats):

- **Baseline (MRV Feasible Only):** `VALID`, 0 violations, 0 unassigned, Soft Score `3391.47`, Keep-Apart Dist `139.5`, `82.17 ms`.
- **Baithak Optimizer (MRV + Simulated Annealing):** `VALID`, 0 violations, 0 unassigned, Soft Score `3594.603`, Keep-Apart Dist `229.5`, `147.65 ms` (`identical=True` across 3 runs).

**Tight-Capacity Forced-Move Repair:**

- Hard Violations `5 -> 0`, 1 household (5 guests) moved, 4 unchanged, Soft Score `237.8 -> 229.4`, Disruption Score `2.0`, `11.53 ms`, immutable v1 preserved (`identical=True` across 3 runs).

---

## Local AWS SAM Execution & Future Cloud Deployment

### Local SAM Lambda + API Gateway Simulation (Port 8002)

**Note the architectural distinction:**

- `uvicorn` (`:8000`): Runs FastAPI locally using in-process `BackgroundTasks` for `/solve` (not Step Functions).
- `sam local start-api` (`:8002`): Runs `app.lambda_handler.handler` inside a Linux `python3.14` Lambda container against DynamoDB Local (`http://host.docker.internal:8001`). Because `local_env.json` leaves `STEP_FUNCTIONS_STATE_MACHINE_ARN` empty, `sam local start-api` executes single-seed solving inline without requiring a Step Functions cloud service.
- **AWS Cloud Deployment (`template.yaml`):** Sets `STEP_FUNCTIONS_STATE_MACHINE_ARN` on `BaithakApiFunction` and runs `BaithakSolverStateMachine` (`statemachine/solve_parallel.asl.json`) across 4 parallel worker Lambdas.

```powershell
docker start baithak-dynamodb-local
cd C:\dev\baithak\backend
sam validate --template-file template.yaml
sam build --use-container
sam local start-api --port 8002 --env-vars local_env.json --warm-containers EAGER
```

### Future AWS Cloud Deployment (Intentionally Skipped for Hackathon)

Live AWS cloud deployment was intentionally skipped because AWS account creation requires payment/billing details. If deploying to an AWS account later:

```powershell
cd C:\dev\baithak\backend
sam build --use-container
sam deploy --guided --parameter-overrides AllowedOrigin=https://your-frontend-domain.com
```

**Honest Cloud Status:** `backend/template.yaml` (including `BaithakSolverStateMachine`) is validated (`sam validate`) and container-built (`sam build --use-container`) locally, and unit-tested (`test_stepfunctions.py`), not deployed or live-cloud-verified on an AWS account.

---

## Security & Privacy

**JWT & Ownership:** Every private route requires a verified RS256 Bearer token and checks `event.owner_sub == organiser.sub`.

**Browser Token Storage Trade-off:** The SPA currently stores the short-lived session object (`baithak_auth_session_v1`) in `localStorage` (`src/context/BaithakContext.tsx`) so API requests can attach `Authorization: Bearer <token>` across page refreshes without backend cookie-proxy infrastructure. In a future production hardening pass, migrating to HttpOnly, Secure, SameSite=Strict cookies (or in-memory access tokens with silent refresh) would eliminate localStorage XSS exposure.

### Rate Limiting

- **Cloud:** `BaithakHttpApi` enforces shared API Gateway edge throttling (`ThrottlingRateLimit: 25`, `ThrottlingBurstLimit: 50`).
- **Local/App:** `SlidingWindowRateLimiter` protects `/auth/*` and `/public/find` (both per-IP and per-token-prefix). In multi-instance Lambda deployments, the in-memory limiter is per-container only and complements—not replaces—API Gateway throttling.

**Public Lookup Privacy:** Tokens are stored SHA-256 hashed, rotated/revoked atomically, and return zero organiser details, internal IDs, dietary notes, or other guests' data.

**Least-Privilege IAM & Storage:** Each Lambda function (API + 4 Step Functions workers) receives only the minimum DynamoDB actions (`GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `ConditionCheckItem`, `BatchWriteItem`; no `Scan`) scoped strictly to `BaithakEventsTable`. `BaithakSolverStateMachine` only invokes its 4 worker Lambdas, and `BaithakApiFunction` only calls `states:StartExecution` on `BaithakSolverStateMachine`.

---

## Current Limitations

- **No Live AWS Cloud Deployment:** Amazon Cognito User Pools, live AWS Step Functions execution, and live AWS DynamoDB are verified via unit tests, ASL/SAM template checks, and local Docker DynamoDB + SAM local rather than a deployed AWS account.
- **Browser localStorage Token Storage:** Frontend Bearer token persistence uses `localStorage` (`baithak_auth_session_v1`) rather than HttpOnly cookies (see Security & Privacy above).
- **Browser-Local Standalone Mode:** Without `VITE_BAITHAK_API_BASE_URL`, frontend workspace state is stored only in `localStorage`.
- **Optional Stage 10 Features Not Implemented:** Amazon Bedrock free-text rule ingestion and S3 export storage are optional enhancements omitted to focus on core constraint correctness, repair, privacy, and testing.

---

## Team & Credits

Built for **Winter Hacks 2026 — WeMakeDevs × AWS Builder Center** (Shaadi Seating Solver — Baithak).