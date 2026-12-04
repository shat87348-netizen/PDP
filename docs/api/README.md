# Satellite Test Task Planning: API reference (simulated)

This is the contract the planning front end expects from the backend. Every endpoint is **simulated** by this project
(`server/api`), backed by an in-memory plan with realistic seed data, so it can be called today. The backend team can
build against these shapes and replace the simulation endpoint by endpoint.

- **Machine-readable:** [`openapi.json`](openapi.json) (OpenAPI 3.0.3; import it into Swagger UI, Postman, etc.)
- **Real request/response pairs:** [`examples/`](examples/): 26 files, generated from the running simulation
- **Base URL (local):** `http://localhost:3003`

```sh
npm run dev            # starts the app and the simulated API on port 3003
npm run docs:api       # regenerates openapi.json and examples/ from the simulation
npm run check:api      # in-process checks of every endpoint, plus "OpenAPI lists exactly the routes in server/api"
npm run smoke:api      # the same endpoints over real HTTP (server must be running)
curl -X POST localhost:3003/api/_mock/reset -H 'content-type: application/json' -d '{"today":"2026-11-12"}'
```

## What the UI uses today

| Endpoint | Used by the UI now? |
|---|---|
| `GET /api/satellites` | **Yes.** The Refresh button calls it. |
| `GET /api/feedback` | **Yes**, when `NUXT_PUBLIC_FEEDBACK_LIVE=true`. Otherwise the UI shows built-in sample feedback. |
| Everything else | **Not yet.** The UI keeps tasks, schedules, strategy and the published plan in the browser's local storage. These endpoints define what it will call once wired to a backend. |

To point the two existing endpoints at real services instead of the simulation: `NUXT_SATELLITES_API_URL` and
`NUXT_FEEDBACK_API_URL` (responses are validated before they reach the UI).

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/satellites` | Satellite catalog |
| GET | `/api/calendar` | Time zone, holidays, default working hours |
| GET | `/api/equipment` | All devices (idle ones included), today's availability |
| GET | `/api/equipment/maintenance?from&to` | Maintenance windows |
| GET / PUT | `/api/strategy` | Scheduling strategy |
| GET | `/api/tasks?satelliteId&status` | List tasks |
| POST | `/api/tasks` | Create a task |
| GET | `/api/tasks/{id}` | One task |
| PUT | `/api/tasks/{id}/relations` | Save prerequisites |
| PUT | `/api/tasks/{id}/schedule` | Set device and occupied intervals |
| GET / POST | `/api/plans/published` | Read / publish the monitoring snapshot ("Complete") |
| GET | `/api/execution/lines` | Today's execution lines |
| POST | `/api/execution/lines/{runId}/commands` | Start / stop / continue / end a line |
| GET / POST | `/api/feedback` | Read a task's downstream report / downstream pushes one |
| POST | `/api/_mock/reset` | **Simulation only**: restore seed data (not part of the real API) |

## Conventions

### Time
- Every timestamp is **ISO 8601 with a UTC offset**, for example `2026-11-12T09:00:00+08:00`. Responses always use the
  plant offset (`+08:00`, Asia/Singapore). Requests may use any offset or `Z`; the value is converted.
- Task times are on **30-minute boundaries** (`:00` or `:30`, no seconds). Anything else is rejected with 422.
- A task's occupied time is a list of **segments** (`start` inclusive, `end` exclusive): **at most one per calendar
  day**, none crossing midnight. A 3-day task started on a Thursday has segments on Thursday, Friday and Monday; the
  weekend stays free. Equipment conflicts are computed on segments, not on the overall start-to-end span.
- Dates (`requestedDate`, `milestone`, holidays, maintenance) are plain `YYYY-MM-DD` in plant time.
- "Today" in the plant time zone decides which execution lines exist.

### Working time
- Default working hours are 09:00-18:00 (9 h/day). Planned days convert to working hours: **10 days = 90 h**.
- Work outside working hours (and on weekends/holidays) is **overtime**: accepted when set manually, flagged as advisory,
  never produced by automatic allocation.

### Errors
Every non-2xx response has the same body. `code` is stable and meant for programs; `message` is for people.

```json
{ "error": { "code": "VERSION_CONFLICT", "message": "Task C-1 was changed by someone else ...", "details": { "currentVersion": 2 } } }
```

| Status | `code` | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST` | Malformed request; `details.field` names the field |
| 404 | `NOT_FOUND`, `NO_FEEDBACK`, `NO_PUBLISHED_PLAN` | Unknown resource, or nothing there yet |
| 409 | `VERSION_CONFLICT` | Optimistic concurrency failed (`details.currentVersion`); `NO_PUBLISHED_PLAN` when operating lines before any publish |
| 422 | `RULE_VIOLATION` | A business rule rejects the change (cycle, locked task, bad device, off-grid time...) |
| 422 | `COMMAND_REJECTED` | The execution system rejects a line command |

### Concurrency
Each task has an integer `version`, starting at 1 and increasing on **every** change (including status changes caused by
execution and feedback). Updates must send it back as `expectedVersion`; a mismatch is `409 VERSION_CONFLICT` and
nothing is changed. The published plan has its own `version`: `POST /api/plans/published` takes `baseVersion` (0 when
nothing was published). Decide whether the real backend keeps this scheme or uses ETag / `If-Match`.

### Enumerations
Values are language-neutral codes; the UI shows English labels.

- **Task `status`:** `pending_arrangement`, `pending_allocation`, `pending_dispatch`, `dispatched`, `running`,
  `interrupted`, `succeeded`, `failed`, `cancelled`, `ended`
- **Stage `status`:** `not_started`, `running`, `succeeded`, `failed`, `interrupted`, `skipped`
- **Line `state`:** `idle`, `running`, `paused`, `failed`, `completed`, `ended`; **actions:** `start`, `pause`, `resume`, `end`

## How the pieces fit

1. **Create** a task (`POST /api/tasks`). It starts `pending_arrangement`, `relationsConfigured: false`, no schedule.
2. **Prerequisites (optional):** `PUT .../relations`. A task with no saved prerequisites can be scheduled and arranged like any
   other: it is simply independent. An empty list with `relationsConfigured: true` records "explicitly none"; `false` means it was
   never saved. Neither blocks scheduling. Prerequisites must be other active tasks of the same satellite; cycles are rejected.
3. **Schedule:** `PUT .../schedule` (device + segments). Automatic allocation is *not* an endpoint in this contract:
   today the UI computes it locally (first fit over devices A-C, avoiding maintenance and bookings, honouring the
   preparation buffer and working hours). Decide whether the backend should own it.
4. **Publish** (`POST /api/plans/published`): snapshots every task for the monitoring views. Later edits do not change the
   snapshot until the next publish. A line cannot start while the live strategy differs from the published one.
5. **Execute:** `GET /api/execution/lines`, then `POST .../commands` on a line's `runId` (URL-encode it: it contains `:`
   and `|`). Only the head task of today's line is operated. A line start needs a saved plan, no unsaved schedule
   changes, succeeded prerequisites outside the line, and no blocking conflicts.
6. **Feedback:** the downstream system calls `POST /api/feedback`. Stages always update; a reported task status is
   adopted unless it would undo a finished task, reopen an ended line, or restart a stopped one. When a task in a running
   line succeeds, the tasks waiting for it start.

## Seed data and behavior of the simulation
- Three satellites (`sat-a`, `sat-b`, `sat-c`), eight devices `Device A`-`Device H` (A-C form the automatic pool),
  maintenance windows for Device B (18-20 Nov 2026) and Device C (1-2 Dec 2026), holidays 25 Dec 2026 and 1 Jan 2027.
- Tasks `A-1`..`A-4`, `B-1`, `B-2` around "today": `A-1` running with stage feedback, `B-1` failed, `A-4` still waiting for
  prerequisites. On a weekend nothing is running yet.
- The simulation applies the **same business rules as the application** (`app/utils/planning`), so errors, allowed
  actions and side effects match what the UI expects. State is in memory only: restart the server or call
  `/api/_mock/reset` to start over.

## Open questions for the backend team
1. **Task identity:** local IDs are `<satellite code>-<n>`; repeat runs created in the monitor are `<original>-R<n>` with
   `repeatOf`. How do downstream executions map to task IDs, especially for repeat runs?
2. **Equipment source:** where do the catalog, availability windows and maintenance updates come from, and in which time zone?
3. **Execution commands:** what are the real command/acknowledgement formats, line identity, and failure handling?
4. **Storage and concurrency:** shared storage, optimistic concurrency scheme, and save-failure behavior.
5. **Allocation ownership:** should the backend run automatic allocation (and "Move to Today" / repeat placement), or keep it in the client?
6. **Holiday calendar:** a real source replaces the two demo dates.
