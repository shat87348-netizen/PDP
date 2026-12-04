# Backend integration analysis

Source: Apifox project **9042939** ("测试任务规划"), 15 endpoints and 26 data models, read on 2026-11-13.
Dev server: `http://10.0.0.3:8050` (no `/api` prefix). Authentication: an **API key in the `token` header**; the token is the
`data` string returned by `POST /auth/login`. Unauthenticated calls return `401` with an empty body.

Every response is wrapped as `{ data, code, msg }`. The meaning of `code` (which value is success) is **not documented**.

## 1. What the backend offers

| Area | Endpoint | Request | Response `data` |
|---|---|---|---|
| Auth | `POST /auth/login` | `{ userName, password, sso }` | token (string) |
| | `GET /auth/currentUser` | - | `UserAuth { id, userName, nickName, roleCode, token, commander, ... }` |
| | `POST /auth/logout` | - | - |
| Config | `GET /globalConfig` | - | `GlobalConfig { id, nodeOverdue, taskBuffer, skipHolidays, workStartTime, workEndTime }` |
| | `POST /globalConfig` | `GlobalConfig` | `GlobalConfig` |
| Satellites | `GET /satellite/all` | - | `[Satellite { id, satCode, code, satName, series, serviceAddress }]` |
| Specification | `GET /testSpecification/tree?keyword&satId` | - | `[SpecificationNode { id, key, name, children, isLeaf, mainVersion, testStage, satId, important }]` |
| Tasks | `GET /task/list?satIds[]` | - | `[SatTaskVo { satId, satName, tasks: [Task] }]` |
| | `POST /task/save` | `TaskDto { id, satId, testItemId, name, startDate, duration, predecessorTaskIds }` | `Task` |
| | `DELETE /task/{id}` | - | - |
| | `POST /task/{id}/schedule` | `{ startDate }` | `Task` |
| | `POST /task/{id}/unschedule` | - | `Task` |
| | `GET /task/position?taskId&moduleType` | - | `TaskPositionVo { taskId, moduleType, x, y }` |
| | `POST /task/position/save` | `TaskPositionDto { taskId, moduleType, x, y }` | - |
| Control | `PUT /task/control` | `{ taskId, satId, controlType: Start \| Pause \| Stop }` | - |

`Task = { id, satId, testItemId, name, startDate (date), duration (int32) }`. `moduleType` is `TaskManage` or `TaskMonitor`.

## 2. The backend model is much smaller than the front end's

The front end schedules **devices and times** (segments, overtime, conflicts, execution lines, feedback). The backend only knows
a task's **start date and duration**. Consequences:

| Front-end concept | In the backend? |
|---|---|
| Task name, satellite, planned days, prerequisites, start date | **Yes** (`Task`/`TaskDto`) |
| Strategy (working hours, buffer, milestone threshold, skip holidays) | **Yes** (`GlobalConfig`) |
| Free block positions on the board / monitor | **Yes** (`task/position`, per task and module) |
| Pick a test item when creating a task | **Yes** (`testItemId` + specification tree) - the UI has no such picker yet |
| Equipment, time segments, overtime, workbench edits | **No** |
| Task **status** (pending, running, succeeded, ...) and downstream **feedback** | **No** (not in any response) |
| Published monitoring plan, execution lines | **No** |
| Calendar / holidays, equipment catalog and maintenance | **No** |
| Start / pause / stop | **Partly** (`task/control`, per task) |
| Login | **Yes**, the front end has none |

## 3. Which endpoints can be integrated

### Ready to integrate (clear mapping)

| Backend | Front-end feature | Mapping notes |
|---|---|---|
| `POST /auth/login`, `GET /auth/currentUser`, `POST /auth/logout` | New sign-in page and session | Everything else needs it. Token goes in the `token` header. |
| `GET /satellite/all` | Satellite cards, Refresh | `id`, `satName`->name. **Two code fields** (`satCode`, `code`): which is the short code used in task IDs? |
| `GET/POST /globalConfig` | Header Strategy dialog | `nodeOverdue`->milestone threshold, `taskBuffer`->buffer days, `workStartTime/EndTime` (`HH:mm:ss`) -> `HH:mm`. Direct. |
| `GET /task/list` | Tasks on the planning board | `startDate` null = pending; set = on that date lane. `duration` is the planned duration in **hours** (a whole number). |
| `POST /task/save`, `DELETE /task/{id}` | New Test Task, prerequisites, delete | Create/update by `id`. Prerequisites go in `predecessorTaskIds`. |
| `POST /task/{id}/schedule`, `/unschedule` | Drag a block onto / off a date | Date only. |
| `POST /task/position/save`, `GET /task/position` | Free block positions | Board = `TaskManage`, monitor = `TaskMonitor`. x = day position, y = pixels. See limits below. |
| `GET /testSpecification/tree` | Test item picker in New Test Task | Needs a new dialog. |

### Integrate partially (needs a decision)

| Backend | Issue |
|---|---|
| `PUT /task/control` | Per task, three actions. The UI has lines with Start / Stop / Continue / End. Proposed: Start->Start, Stop->Pause, **Continue->Start**, End->Stop. Needs confirming. |
| Task positions | `GET /task/position` returns **one** task per call (no bulk), so N tasks = N requests. The monitor view stores a position **per card per day**; the backend stores one per task. |

### Cannot be integrated yet (no endpoint)

Equipment and device allocation, time segments and overtime (workbench), task status and downstream feedback (monitoring colours,
stage dialog), published plan and execution lines, calendar/holidays, equipment catalog. These stay on the simulation or local logic
until the backend adds endpoints.

## 4. Gaps and questions for the backend team

1. **`Task` has no prerequisites on read.** `TaskDto` accepts `predecessorTaskIds`, but `Task` (and therefore `/task/list`) does not return
   them, so arrows cannot be loaded after a refresh. Please add `predecessorTaskIds` to `Task`.
2. **No task status.** Monitoring needs `status` (and ideally the latest feedback). Is that a separate service?
3. **Success code.** Observed: a login with an empty body returned **HTTP 200** with `{ "data": null, "code": 400, "msg": "账号不存在" }`, so business errors travel in the envelope, not as HTTP errors, and `code` 200 is very likely success. Please confirm the list of codes (the documented 400 responses have no schema).
4. **Which satellite code?** `satCode` or `code`?
5. **`duration` unit.** Hours (decided): the app now plans a task in whole hours, and sends and reads `duration` as hours.
6. **`startDate` semantics.** Is "schedule" only a date, with no device or time? Who allocates devices?
7. **IDs.** Does `POST /task/save` without `id` create and return a new id? Format of ids?
8. **Position `x`.** Pixels or days? We propose x = fractional day (zoom-independent) and y = pixels.
9. **Bulk positions.** Can `GET /task/position` accept several task ids, or a satellite id, to avoid N calls?
10. **Control.** Meaning of Pause vs Stop; how does the UI continue a paused task? Is control per task or per line?
11. **Roles.** `UserAuth.roleCode` and `commander`: do they change what a user may do?
12. **Execution status stream.** How does the front end learn that a task started, finished or failed after `task/control`?

## 5. Observed against the dev server (2026-11-13)

Only unauthenticated, read-only or empty-body requests were made; no credentials were used.
- `GET /satellite/all`, `GET /task/list` without a token: **HTTP 401**, empty body.
- `POST /auth/login` with `{}`: **HTTP 200**, `{ data: null, code: 400, msg: "账号不存在" }` (account does not exist).
- The server is reachable from this machine, but a machine-wide `HTTP_PROXY` (a local proxy tool) breaks requests made with
  `fetch`/`$fetch` inside the app's server. The proxy therefore uses Node's own `http` client with its own agent.

## 6. Proposed integration design

- **Server-side proxy.** The browser never talks to `10.0.0.3` directly (CORS, token exposure). A Nitro route `/backend/**` forwards
  only the 15 known endpoints to `NUXT_BACKEND_URL`, keeps the token in an httpOnly cookie, and adds it as the `token` header.
  With no backend URL configured the app keeps using the simulation.
- **Adapter layer** (pure, unit-tested): backend DTOs <-> the app's task/strategy/satellite/position models, plus `{data, code, msg}`
  unwrapping with one error type.
- **Dates first.** The backend's task has a date and a duration. The board is mapped to that: `startDate` = the date lane. Devices and
  times (workbench) are still computed locally and are **not persisted** until the backend can store them.
- **Order:** (1) sign-in and session, (2) satellites + strategy, (3) tasks: list, save, delete, schedule/unschedule, (4) positions,
  (5) test specification picker, (6) control.
- **Built so far:** the adapter layer (`app/utils/backend/mapping.ts`), the allow-listed proxy (`/backend/**`, enabled with
  `NUXT_BACKEND_URL=http://10.0.0.3:8050`), and `scripts/probe-backend.ts` (`BACKEND_USER=... BACKEND_PASSWORD=... npm run probe:backend`),
  which checks the real responses against the mapping. Nothing in the UI uses them yet.

## 7. Integration status

| Step | Status |
|---|---|
| 1. Sign-in, session, sign-out | Done (tested against the stand-in; the real login is untested) |
| 2. Satellites (`/satellite/all`) | Done |
| 3. Strategy (`/globalConfig`) | Done |
| 4. Tasks: list, save, delete, schedule, unschedule | Done (see below) |
| 5. Block positions (`/task/position`) | Done (tested against the stand-in) |
| 6. Specification tree picker (`/testSpecification/tree`) | Done (tested against the stand-in) |
| 7. Task control (`PUT /task/control`) | Done (tested against the stand-in) |
| 8. Run state and prerequisites read from `GET /task/list` (`state`, `predecessorTasks`) | Done (the real field names come from the probe; the values are tolerant guesses, tested against the stand-in) |
| 9. Specification tree: HTTP 202 with an error envelope, or no body | Done (the real tree works for a satellite with a model server address; its shape is covered by a test) |

**How tasks work in backend mode.** The task list comes from `GET /task/list`. Creating a task, saving prerequisites, dropping a
task on a date (or off it), Complete Arrangement and deleting a task are each sent to the backend first and kept in the app only
once the backend accepts them; a refusal shows the backend's own message and changes nothing. Complete Arrangement computes devices
and times locally, then sends each task's start date.

**Known limits until the backend changes.**
- Prerequisites, devices, times, status and feedback are **not returned** by the backend, so the app keeps them in this browser. They
  survive a reload on the same browser but not on another browser or after clearing browser data.
- Changes made in the manual adjustment screen, the monitor (edit mode, Move to Today) and the task tree (placement, repeat runs) are
  still local: their date changes are not sent to the backend and are replaced by the backend's dates on the next reload.
- A new task is created with `POST /task/save` **without an `id`** (we assume the backend assigns one and returns it).
- Deleting a task the app thinks is free is still refused by the backend if the backend knows of a dependent (the app does not
  know prerequisites of tasks created elsewhere).

**How positions work in backend mode.**
- Dropping a block on the planning board saves `TaskManage` with `x` = the block's centre as a fractional day (days since 1970, so it
  is independent of zoom) and `y` = pixels from the top of the lane. Dragging a monitor month-view card saves `TaskMonitor` with
  `x` = 0 and `y`. Saves run in the background, in order per task; a failure shows a warning (at most every 10 seconds) and the
  position is kept locally.
- After sign-in the app reads positions back: one call per task and module (board for tasks with a date, monitor for scheduled
  tasks), six at a time. A task whose position cannot be read keeps its local one.
- **Assumptions to confirm:** (1) a task with no saved position returns `data: null` (a `code` 400/404 is also treated as "none");
  (2) the backend cannot delete a position, so when a block goes back to the pending area the app saves **`x = -1`**, which it reads
  back as "no position". A real delete or a documented "cleared" value would be better.
- Only month-view monitor heights are synced (one per task); day-view heights and column widths stay local.
- Cost: up to 2 requests per task on every sign-in or reload. A bulk read (by satellite, or a list of task ids) would remove this.

**How the test item picker works.** In backend mode, New Test Task shows a searchable tree of the chosen satellite's specification
(`GET /testSpecification/tree?satId&keyword`; the search waits 300 ms after typing and the backend filters). Picking a leaf sends its
`id` as `testItemId` with `POST /task/save` and fills the task name when it is empty. The picker is optional; the simulation mode does not show it.
- **Assumptions to confirm:** a node's `id` (falling back to `key`) is what `testItemId` expects; `isLeaf` marks a pickable test (when
  missing, a node without children counts as a leaf); `satId` filtering and `keyword` filtering are done by the backend and keep the parent nodes of matches.
- Read-back: `testItemId` returned by `/task/list` is kept on the task, but the UI does not display it yet.

**How task control works.** The monitor's line buttons (Start, Stop, Continue, End on today's head task) first work out locally which
tasks of the line change. In backend mode each of those tasks is then sent, one after another, with `PUT /task/control`
`{ taskId, satId, controlType }`: **Start -> Start, Stop -> Pause, Continue -> Start, End -> Stop**. The line changes in the app only
after every task was accepted. If the backend refuses one, its message is shown and nothing changes here; if some tasks were already
accepted the message says how many (reload and compare, since those tasks are now ahead of the app). Buttons are disabled while the calls run.
- **Assumptions to confirm:** the mapping above (in particular End -> Stop and that Start continues a paused task); control is per
  task, not per line; a success response means the command was accepted, not that execution started.
- **Not integrated:** the backend gives no way to read a task's run state, so statuses (running, interrupted, succeeded, feedback) still
  come from the app's own simulation. Per-task calls can leave a line half-applied on a failure; a per-line call would avoid that.

**What the real backend sends that its documentation does not show** (from `npm run probe:backend`, 2026-11-13). Each task in
`GET /task/list` carries `state` and `predecessorTasks` as well as the documented fields.
- **`state` -> status.** Running, paused/interrupted, succeeded (success/completed/finished), failed, cancelled and stopped/ended are
  recognised in any case and with any separator, and set the task's status. A state that means "not started" (pending, waiting, ...)
  undoes a local simulated "running". Any other wording is **ignored, not guessed**: the probe lists the states it saw and says
  which ones the app does not understand, so the mapping can be completed from a real run.
- **`predecessorTasks` -> prerequisites.** A list of ids or of task objects (`{ id }` / `{ taskId }`). When present it replaces the
  prerequisites the app knew and marks them saved (so the arrows come back after a reload or on another browser); an empty list means
  none; when absent the app keeps what it knows. A prerequisite that is not another task of the same satellite is dropped.
- **Status is read on sign-in and on Refresh**, not after every control call, so a backend whose state lags is not mistaken for a
  failed command.
- **Specification tree:** it needs a satellite. Called without `satId` the real server answers **HTTP 202** carrying an ordinary error
  envelope, `{ "data": null, "code": 400, "msg": "卫星ID不能为空" }` ("satellite ID cannot be empty"); the app always sends `satId`, and
  the envelope's `code` (not the HTTP status) is what decides success. For a satellite whose `serviceAddress` is null (the first two on
  the real backend) it answers `{ "code": 400, "msg": "型号服务器地址未配置" }` (model server address not configured): the tree appears to come
  from each satellite's own model server, so it is a **backend setting to ask for**, not an app fault. The picker then shows that message
  and the task can still be created without a test item. A success with no body at all is also handled: the picker
  says "The test specification is not ready yet. Try again in a moment." The body of a successful tree is still unseen.
- **Seen on the real backend (probe with `token: dev`, signed in as "tester", role SA):** every task has `state` (`PendingDispatch`) and
  `predecessorTasks` (`[]`); the state names look like the app's own statuses in PascalCase, so `PendingArrangement`, `PendingAllocation`,
  `PendingDispatch`, `Dispatched`, `Running`, `Interrupted`, `Succeeded`, `Failed`, `Cancelled`, `Ended` are all understood. The pending states
  leave the local status alone (the app knows the plan in more detail); the later states are taken over.
- **Task ids are UUIDs** (`d34156c1-9178-437c-843c-10af9796c2ec`) and a task's `satId` can be a plain word (`test`). Blocks, lists and
  charts show the first 8 characters; the details panel shows the whole id.
- **Satellites:** `code` is short (`11`, `E5`) and `satCode` longer (`CS121`, `测试`); the app uses `code` for the badge.
- **`GET /globalConfig` on a fresh backend is all null** (even `id`); the app falls back to its defaults and writes them on the first save.
- **The tree works for a satellite that has a model server address**: `GET /testSpecification/tree?satId=test` (that satellite's `serviceAddress` is
  `http://127.0.0.1:8020`) returns two top-level nodes. Nodes are `{ id, key, name, children, isLeaf, mainVersion, testStage, satId, important }` with
  UUID ids; a leaf has `children: []` and `isLeaf: true`; `mainVersion` is a boolean (`false`), `testStage` and `satId` are null. Only 2 of the 10
  satellites have a `serviceAddress`, and one of them (`"0"`) answers HTTP 202 with `"Host cannot be null"`; for the rest the answer is
  `型号服务器地址未配置`. **Ask the backend team which satellites should have a model server.**
- **Still unknown:** the shape of a non-empty `predecessorTasks` (ids and task objects are both handled).

## Development token (no sign-in)

`npm run dev` uses the real sign-in (login page, route guard, sign-out). To skip it with a fixed token instead:

```bash
npm run dev:token      # NUXT_BACKEND_URL (default http://127.0.0.1:8050) + NUXT_BACKEND_DEV_TOKEN=dev + backend mode, port 3003
NUXT_BACKEND_URL=http://10.0.0.3:8050 npm run dev:token                                                      # another backend
BACKEND_TOKEN=dev npm run probe:backend                                                                       # the read-only probe, no credentials
```

- The proxy sends `token: dev` on every backend call. There is no login page, no route guard and no sign-out; the header shows an
  orange "Development token" badge instead of the user menu.
- The token value stays on the server (a private setting). The page only learns that the development token is in use.
- If the backend does not accept it (HTTP 401), the app says so ("The backend did not accept the development token") instead of
  going to a sign-in page that does not exist.
- Leave `NUXT_BACKEND_DEV_TOKEN` unset in production: sign-in then works as before (the login page, the httpOnly token cookie, the guard).
- The stand-in server accepts `token: dev` as well, so the same flow works without the real backend.

**Task duration is in hours.** A task's planned duration is a whole number of hours; `GET /task/list` and `POST /task/save` carry it as
`duration`, which the app now reads and writes in hours (it used to be treated as days). Two half-hour slots per hour: a 36 hour
task takes 72 slots, spread over as many working days as it needs. Changing the working hours (Strategy) no longer changes how long a
task takes, only where it fits. The simulated API (`docs/api`) uses `plannedHours` for the same thing.

## Debugging the backend calls

By default the browser calls this app (`http://localhost:3003/backend/...`) and the app's server forwards to `NUXT_BACKEND_URL`. That is
on purpose: the machine's system proxy (a local proxy tool on `127.0.0.1:1082`) exempts only localhost, so a browser that called
`10.0.0.3` itself would be sent to that proxy and fail with `net::ERR_EMPTY_RESPONSE`; the server side uses Node's own HTTP client
and reaches the backend directly.

- **The terminal log (development only):** the terminal running `npm run dev` prints one line per backend call, for example
  `[backend] GET http://10.0.0.2:8050/task/list -> 200 (45 ms, 4046 bytes)`. With `NUXT_BACKEND_DEBUG=1` it also prints the request and
  response bodies (cut short; sign-in details and the token are never printed), e.g. `NUXT_BACKEND_DEBUG=1 npm run dev`.
- **Slow first call:** the real backend's first `GET /task/list` after a quiet spell took about 19 s once (later calls: 0.1 s). The
  proxy waits up to 30 s (`NUXT_BACKEND_TIMEOUT_MS` changes it); earlier it gave up after 10 s with a 502.
- **See where each call went (development only):** every `/backend/...` response carries `x-upstream-url`, `x-upstream-status` and
  `x-upstream-ms`: open a request in the Network tab, then Headers, then Response headers.
- **Direct mode (the browser calls the backend itself, so the Network tab shows `10.0.0.2:8050` URLs):** `NUXT_BACKEND_DIRECT=true npm run dev`
  (`NUXT_BACKEND_DIRECT=true` with the development token). **It fails with `net::ERR_EMPTY_RESPONSE` while a proxy tool captures the
  traffic** (seen in Chrome here: the system exceptions list contains `198.18.0.0/15`, the fake-IP range of Clash/Surge-style tools, which
  usually capture all traffic whatever the system exceptions say; the tool's own rules must send `10.0.0.0/8` direct, for example
  `IP-CIDR,10.0.0.0/8,DIRECT,no-resolve`, and macOS's own "Bypass proxy settings" list should also contain `10.0.0.0/8`). The backend
  already allows any origin with CORS (it answers preflights for the `token` header) and works with `token: dev`. In this mode the page can
  see the backend address and the token, so it is for debugging only. If the call fails, the app says "The browser could not reach the
  backend directly (check the address, the network and CORS)".
- **Address:** only `http://10.0.0.2:8050` answers from this machine; `10.0.0.3:8050` did not respond at all.
- **`10.0.0.3` is this Mac, not the backend.** The dev server lists `http://10.0.0.3:3003/` among its network addresses, so `10.0.0.3` is the
  developer's own machine; the backend is `10.0.0.2`. Starting the app with `NUXT_BACKEND_URL=http://10.0.0.3:8050` makes every backend
  call fail at once (502). The proxy now says so in development: "The backend refused the connection (nothing is listening at
  10.0.0.3:8050)", with the failing URL and the error code in the terminal. (The other causes are told apart too: address not found,
  host unreachable, connection closed without an answer, no answer in time.) Check which address a running server uses with
  `ps eww -p <pid> | tr ' ' '\n' | grep NUXT_BACKEND_URL`.

