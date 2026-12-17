# BAITHAK — Wedding Seating Solver & Floorplan Studio

**Tagline:** *Thoughtful Seating. Beautiful Celebrations.*

BAITHAK is a frontend web application for Indian destination weddings and multi-family celebrations. It enables wedding planners and families to configure heritage banquet venues, paint thermal comfort zones, import and organize guest households, enforce seating constraints, run deterministic or backend-assisted seating optimization, review repair diffs side-by-side, track versioned snapshots, and export print-ready banquet binders.

---

## Frontend Setup Instructions

### Prerequisites
- Node.js 20+ (tested on Node.js 22)
- npm

### Installation & Development
```bash
# Install dependencies
npm install

# Start the Vite development server on http://localhost:3000
npm run dev

# TypeScript type check
npm run lint

# Production build (outputs to dist/ and copies static assets under dist/src/assets)
npm run build

# Preview production bundle
npm run preview
```

---

## Project Structure

```text
.
├── .env.example                        # Environment variable template
├── index.html                          # HTML entry point & typography imports
├── metadata.json                       # Application metadata
├── package.json                        # Scripts and dependencies
├── tsconfig.json                       # TypeScript compiler configuration
├── vite.config.ts                      # Vite configuration & static asset copy plugin
└── src/
    ├── App.tsx                         # Root layout shell & hash-synced section router
    ├── index.css                       # Tailwind CSS v4 styles & print binder rules
    ├── main.tsx                        # React 19 entry point
    ├── assets/images/                  # Bundled heritage courtyard & pavilion imagery
    ├── components/
    │   ├── guests/
    │   │   └── CsvImportModal.tsx      # Multi-step CSV guest upload, validation & preview
    │   ├── layout/
    │   │   ├── TopHeader.tsx           # Single-line 8-item top bar, profile/account menu & mobile drawer
    │   │   └── Sidebar.tsx             # Legacy sidebar module preserved on disk (unused in top-nav shell)
    │   ├── ui/
    │   │   ├── ImageWithFallback.tsx   # Image renderer with src-reset & graceful fallback card
    │   │   ├── Modal.tsx               # Accessible dialog container
    │   │   ├── StateViews.tsx          # Standardized EmptyState, LoadingState & StatusBanner
    │   │   └── ToastStack.tsx          # Non-blocking workspace notifications
    │   └── versions/
    │       └── VersionHistoryModal.tsx # Timeline inspector, snapshot creator & restore controls
    ├── context/
    │   └── BaithakContext.tsx          # Workspace state, localStorage persistence & service wiring
    ├── data/
    │   └── seedData.ts                 # Multi-celebration sample weddings (Jagmandir & Taj Falaknuma)
    ├── engine/
    │   └── seatingSolver.ts            # Deterministic constraint evaluator, solver & table suggester
    ├── pages/
    │   ├── DashboardPage.tsx           # Timeless Elegance editorial hero, KPIs & area occupancy overview
    │   ├── VenuePage.tsx               # Venue/area/table CRUD & interactive 8×5 thermal zone painter
    │   ├── GuestsPage.tsx              # Guest CRUD, household grouping, filters & CSV import launch
    │   ├── RulesPage.tsx               # Together, Separate & Proximity seating constraint builder
    │   ├── SolverPage.tsx              # Lock-preserving / full re-optimize solver & reasoning log
    │   ├── SeatingPlanPage.tsx         # Visual table rings, drag-and-drop, tap-to-seat & swap guards
    │   ├── RepairReviewPage.tsx        # Repair diff comparison, conflict resolver & version timeline
    │   └── ShareExportPage.tsx         # Print binder, CSV export, JSON backup & text/share summary
    ├── services/
    │   ├── baithakContracts.ts         # Typed API contracts, request/response models & diff helpers
    │   ├── localBaithakAdapters.ts     # Browser-local adapters (explicitly labeled local-adapter)
    │   ├── httpBaithakAdapters.ts      # Production HTTP adapters (`fetch` + structured error handling)
    │   └── baithakApi.ts               # Service factory selecting HTTP vs. local adapters
    ├── types/
    │   └── baithak.ts                  # Shared domain types (Guest, Venue, Rule, Version, RepairProposal)
    └── utils/
        └── csvGuestImport.ts           # RFC-4180-style CSV parser, duplicate detector & row validator
```

---

## Implemented Frontend Features

1. **Single-Line Top Navigation & Editorial Dashboard**
   - Unified sticky single-line top navigation containing the `BAITHAK` wordmark, all 8 workspace sections in one horizontal row on desktop/tablet, celebration switcher, planner profile/account menu (with `Reset Sample Data` and `+ New Wedding`), and an animated mobile hamburger drawer.
   - Editorial luxury hero over the preserved heritage courtyard photograph with KPI summary strip, area-by-area occupancy bars, thermal comfort / step-free counts, and recent planner activity.
   - Hash-synced section navigation (`#dashboard`, `#venue`, `#guests`, `#rules`, `#solver`, `#seating-plan`, `#repair-review`, `#share-export`) with `pushState` / `popstate` browser history support and fallback to `#dashboard` on invalid routes.
   - Switch between multiple weddings or create a new wedding celebration; workspace state persists automatically in `localStorage` (`baithak_workspace_v1`).

2. **Venue Editor & Interactive 8×5 Thermal Zone Painter**
   - Create/edit venue profile, seating areas (step-free vs. heritage steps, ambience), and banquet tables (shape, capacity, proximity, step-free flag, thermal zone).
   - Interactive 8×5 floorplan grid supporting **Warm** (near heaters/braziers), **Neutral**, and **Draughty** (open courtyard breeze) zone painting, drag-or-tap table placement on grid tiles, legend metrics, and zone reset.

3. **Guest Directory, Household Grouping & CSV Import**
   - Full Add / Edit / Delete guest management preserving seat-lock and assignment metadata accurately on edits.
   - Search, RSVP status filter (`All`, `Confirmed`, `Pending`, `Declined`), flat table view, and collapsible **Household Grouping** view with seat/accessibility/elder counts per household.
   - **CSV Guest Import** (`CsvImportModal` + `csvGuestImport.ts`): file upload or downloadable sample template, header validation, row-level field validation (name, RSVP, category, accessibility, dietary, seating preference), duplicate detection against both the existing directory and within the CSV file, selectable valid rows, and pre-import snapshot checkpointing.

4. **Seating Rules & Deterministic Solver**
   - Define **Keep Together**, **Keep Separate**, and **Table Proximity / Accessibility** rules with enable/disable toggles and validation.
   - Run **Preserve Locked Seats** or **Full Re-Optimization** solver passes with transparent per-guest placement reasoning and honest conflict/unassigned reporting.

5. **Interactive Seating Plan (Desktop Drag-and-Drop + Touch Tap-to-Seat)**
   - Visual circular/rectangular seat rings per table with conflict, lock, and step-free indicators.
   - HTML5 drag-and-drop on desktop paired with **Tap-to-Seat** quick action buttons inside every table card for mobile and tablet touchscreens.
   - **Placement Guard** enforcing table capacity, step-free accessibility requirements, and separation rules on both direct assignment and guest-to-guest seat swaps.

6. **Repair Mode & Version History**
   - **Repair Mode Comparison** computes and visualizes `Old vs. Updated` rosters per banquet table, highlighting **Moved**, **Newly Seated**, and **Removed/Unassigned** guests alongside movement and conflict-reduction statistics before applying changes.
   - **Version History Timeline** logs solver, repair, pre-import, restore, and manual checkpoints with timestamps, per-table snapshot inspection, and one-click rollback.

7. **Share & Export**
   - Print-formatted banquet seating binder (`@media print` styles), table-by-table CSV download, full JSON workspace backup, clipboard summary copy, and Web Share fallback.

---

## Environment Variables

Defined in `.env.example`:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `VITE_BAITHAK_API_BASE_URL` | Optional | Base URL of the production BAITHAK backend API (e.g., `https://api.baithak.example.com/v1`). When unset or empty, the frontend runs cleanly on clearly labeled browser-local adapters (`local-adapter`). |
| `GEMINI_API_KEY` | Reserved | Listed in `.env.example` for AI Studio host environments; not required by the frontend workspace. |
| `APP_URL` | Reserved | Host URL injected by runtime environments. |

---

## Backend Integration Requirements

The frontend cleanly separates service contracts (`src/services/baithakContracts.ts`), local adapters (`src/services/localBaithakAdapters.ts`), and HTTP production adapters (`src/services/httpBaithakAdapters.ts`). When `VITE_BAITHAK_API_BASE_URL` is configured, `createBaithakServices()` switches to the HTTP adapters and calls the following REST endpoints:

### 1. Seating Solver
- **Endpoint:** `POST {VITE_BAITHAK_API_BASE_URL}/seating/solve`
- **Request Body:**
  ```json
  {
    "weddingId": "wed-1",
    "mode": "respect_locks | full_reoptimize",
    "venue": { "...": "Venue object" },
    "guests": [ "...Guest[]" ],
    "rules": [ "...SeatingRule[]" ]
  }
  ```
- **Expected Response (`200 OK`):**
  Returns either `{ "updatedGuests": Guest[], "summary": SolverRunSummary }` or `{ "assignments": Record<string, { "tableId": string | null, "reason"?: string }>, "summary"?: SolverRunSummary }`.

### 2. Repair Mode Diff
- **Endpoint:** `POST {VITE_BAITHAK_API_BASE_URL}/seating/repair`
- **Request Body:**
  ```json
  {
    "weddingId": "wed-1",
    "mode": "respect_locks | full_reoptimize",
    "baselineVersionId": "ver-123 | null",
    "venue": { "...": "Venue object" },
    "guests": [ "...Guest[]" ],
    "rules": [ "...SeatingRule[]" ]
  }
  ```
- **Expected Response (`200 OK`):**
  Returns either a full `RepairProposal` payload (`movedGuests`, `addedGuests`, `removedGuests`, `proposedGuests`, etc.) or `{ "proposedGuests": Guest[], "notes"?: string }` (which the frontend automatically diffs via `computeRepairDiff`).

### 3. Version History
- **List Versions:** `GET {VITE_BAITHAK_API_BASE_URL}/seating/versions?weddingId=<id>` → `{ "versions": SeatingVersion[] }`
- **Create Snapshot:** `POST {VITE_BAITHAK_API_BASE_URL}/seating/versions` with `{ "weddingId", "label", "source", "guests" }` → `{ "version": SeatingVersion }`
- **Restore Version:** `POST {VITE_BAITHAK_API_BASE_URL}/seating/versions/:versionId/restore` with `{ "weddingId" }` → `{ "version": SeatingVersion, "restoredGuests": Guest[] }`

### Error Contract
Non-2xx responses or malformed payloads trigger `BaithakApiError` (`NETWORK_ERROR`, `HTTP_ERROR`, `INVALID_RESPONSE`), surfacing dismissible inline error banners and toast notifications without corrupting local state.

---

## Known Limitations

- **Client-Side Persistence by Default:** Without a configured backend API, weddings, guests, venue layouts, and version history are stored in browser `localStorage` (`baithak_workspace_v1`). Clearing browser site data or switching devices does not sync state automatically.
- **No Built-In Multi-User Auth / Real-Time Sync:** Concurrent multi-planner editing and role-based access control require backend persistence and WebSocket/collaboration infrastructure.
- **Heuristic Client Solver:** The browser-local solver (`src/engine/seatingSolver.ts`) uses deterministic greedy + local constraint scoring rather than a server-side Integer Linear Programming (ILP) / CP-SAT solver for massive multi-thousand-guest banquets.
- **Wedding Project Creation/Deletion Sync:** `VITE_BAITHAK_API_BASE_URL` currently covers Solver, Repair, and Version History endpoints; wedding project CRUD (`createWedding`, guest/venue edits) remains local until project persistence endpoints are added.
- **Touch Dragging:** Native HTML5 `draggable` attributes do not trigger on most mobile browsers; touchscreen users should use the integrated **Tap-to-Seat** (`Seat <Name> Here`) buttons inside each table card or the Selected Guest reassignment dropdown.
