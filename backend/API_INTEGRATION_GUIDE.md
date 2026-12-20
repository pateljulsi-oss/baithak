# Baithak Frontend-to-Backend Integration Guide

> **Integration Status:** The backend (`baithak-backend`) and your React + TypeScript frontend have been designed for compatibility, **but live end-to-end integration between the two projects has not been executed or verified yet.** Run both apps together and test each flow before assuming full compatibility.

---

## 1. Base URL & CORS Configuration

- **Local Backend URL:** `http://127.0.0.1:8000/api/v1`
- **Local Frontend URL (from frontend `package.json`):** `http://localhost:3000`
- **CORS:** `app/config.py` already allows `http://localhost:3000`, `http://127.0.0.1:3000`, and `http://localhost:5173`.
- For AWS deployment, pass your deployed frontend origin via the `AllowedOrigin` parameter in `template.yaml`.

---

## 2. Important Differences vs. Existing `httpBaithakAdapters.ts` (Breaking Changes to Plan For)

When your frontend's `VITE_BAITHAK_API_BASE_URL` is set, `src/services/httpBaithakAdapters.ts` currently expects synchronous endpoints (`/seating/solve`, `/seating/repair`, `/seating/versions`). The backend implements the full `/api/v1` architecture:

1. **Event-First Persistence:** Instead of sending the entire `venue`, `guests`, and `rules` payload inside `/solve`, the backend stores the Event in persistence (in-memory locally, DynamoDB on AWS) with optimistic `expected_revision` checks.
2. **Asynchronous Solve Job:** `POST /api/v1/events/{eventId}/solve` returns **HTTP 202** with a `job_id`, and the frontend polls `GET /api/v1/jobs/{job_id}` until `status === "COMPLETED"` (or `"FAILED"`).
3. **Explicit `Household` Entity:** The frontend currently groups guests only by the `familyGroup` string (`src/types/baithak.ts`). The backend requires explicit `Household` objects (`household_id`) and **never** auto-merges guests simply because they share `familyGroup`.
4. **Snake Case JSON:** FastAPI / Pydantic v2 outputs `snake_case` field names (`full_name`, `assigned_table_id`, `cold_sensitive`), whereas the existing frontend TypeScript types use `camelCase` (`fullName`, `assignedTableId`, `coldSensitive`). You will map these inside `httpBaithakAdapters.ts` (or a mapper module) when integrating.
5. **Solver Status States:** Always handle `VALID`, `INFEASIBLE`, `TIMEOUT`, and `INVALID_INPUT` explicitly in the UI—never treat `TIMEOUT` as `INFEASIBLE`.

---

## 3. Field Mapping: Frontend ↔ Backend

### Guest Fields
| Frontend (`src/types/baithak.ts`) | Backend (`app/domain/guest.py`) | Notes |
| :--- | :--- | :--- |
| `id` | `id` | Unique guest ID |
| `fullName` | `full_name` | Required string |
| `category` | `category` | Exact enum match (`"Bride Family"`, etc.) |
| `familyGroup` | `family_group` | Display/metadata only; does **not** force household grouping |
| *(Missing in frontend)* | `household_id` | **Add to frontend:** Explicit `Household.id` |
| `ageGroup` | `age_group` | Exact enum match (`"Elder (65+)"`, etc.) |
| `rsvpStatus` | `rsvp_status` | `"Confirmed" \| "Pending" \| "Declined"` |
| `dietary` | `dietary` | String |
| `accessibility` | `accessibility` | Exact enum match (`"Wheelchair Access"`, `"Step-Free Seating"`, etc.) |
| *(Missing in frontend)* | `cold_sensitive` | **Add to frontend:** `boolean` (never placed in `draughty` tables) |
| *(Missing in frontend)* | `seat_units` | **Add to frontend:** `number` (`2` by default for wheelchair clearance) |
| *(Missing in frontend)* | `companion_guest_id` | **Add to frontend:** `string \| null` for required companion seating |
| `seatingPreference` | `seating_preference` | Exact enum match |
| `notes` | `notes` | Optional string |
| `assignedTableId` | `assigned_table_id` | `string \| null` |
| `lockedSeat` | `locked_seat` | `boolean` |

### Table Fields
| Frontend (`SeatingTable`) | Backend (`app/domain/venue.py`) | Notes |
| :--- | :--- | :--- |
| `id`, `name`, `areaId`, `capacity`, `shape`, `proximity`, `stepFree`, `vipReserved`, `thermalZone` | `id`, `name`, `area_id`, `capacity`, `shape`, `proximity`, `step_free`, `vip_reserved`, `thermal_zone` | Exact enum values match |
| `gridPos` (`{ col, row }`) | `grid_pos` + `x`, `y` | Backend syncs `x`/`y` from `grid_pos` if omitted |
| *(Missing in frontend)* | `wheelchair_capacity` | **Add to frontend:** `number` (`0` when `step_free === false`) |
| *(Missing in frontend)* | `near_heater` | **Add to frontend:** `boolean` for heater proximity scoring |

### Rule Types
Frontend rule types (`keep_family_together`, `keep_together`, `separate`, `elderly_priority`, `accessibility_priority`, `prefer_stage_zone`) are all accepted, plus backend types (`keep_household_together`, `companion_required`, `cold_sensitive_away_from_draughty`, `prefer_warm_seating`, `prefer_heater_proximity`, `vip_stage_proximity`, `prefer_area`, `balanced_composition`).

---

## 4. Recommended Frontend Updates (Later Integration Step)

When you are ready to connect the React app (`httpBaithakAdapters.ts`):
1. Add `householdId?: string`, `coldSensitive?: boolean`, `seatUnits?: number`, and `companionGuestId?: string | null` to `Guest` in `src/types/baithak.ts`.
2. Add `Household` interface and `wheelchairCapacity?: number` / `nearHeater?: boolean` to `SeatingTable`.
3. Track `revision: number` on `WeddingProject` and send `expected_revision` on venue/household/rule/repair calls.
4. Update `httpBaithakAdapters.ts` to call `/api/v1/events/...`, poll `/api/v1/jobs/{job_id}`, and map `snake_case` responses to frontend `camelCase`.

---

## 5. TypeScript Types & Example `fetch()` Calls

```typescript
export type SolverStatus = "VALID" | "INFEASIBLE" | "TIMEOUT" | "INVALID_INPUT";

export interface ApiSolveAccepted {
  job_id: string;
  event_id: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  poll_url: string;
}

export interface ApiJobStatus {
  job_id: string;
  event_id: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  solver_status: SolverStatus | null;
  plan_id: string | null;
  plan_version: number | null;
  error: string | null;
  plan: Record<string, unknown> | null;
}

const API_BASE = "http://127.0.0.1:8000/api/v1";

export async function createEvent(name: string) {
  const res = await fetch(`${API_BASE}/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, city: "Udaipur", couple_names: "Meera & Kabir" }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function solveAndPoll(eventId: string, seed = 42): Promise<ApiJobStatus> {
  const startRes = await fetch(`${API_BASE}/events/${eventId}/solve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "respect_locks", seed, time_budget_ms: 5000 }),
  });
  if (!startRes.ok) throw new Error(await startRes.text());
  const accepted: ApiSolveAccepted = await startRes.json();

  for (let i = 0; i < 30; i++) {
    const pollRes = await fetch(`${API_BASE}/jobs/${accepted.job_id}`);
    if (!pollRes.ok) throw new Error(await pollRes.text());
    const job: ApiJobStatus = await pollRes.json();
    if (job.status === "COMPLETED" || job.status === "FAILED") {
      return job;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Timed out polling solve job");
}

export async function repairPlan(eventId: string, expectedRevision: number) {
  const res = await fetch(`${API_BASE}/events/${eventId}/repair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      expected_revision: expectedRevision,
      mode: "respect_locks",
      seed: 42,
      apply: true,
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}