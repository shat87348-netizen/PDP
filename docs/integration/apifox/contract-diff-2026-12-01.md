# Apifox contract compared with the app (2026-12-01)

Source: `apifox export --project 9042939 --format openapi --oas-version 3.0`, saved as [openapi.json](openapi.json)
(the project is "测试任务规划", version 1.0). The previous read was on 2026-11-13 (see ../backend-integration-analysis.md).

## Changes since 2026-11-13

| Change | Effect on the app |
|---|---|
| **New `GET /task/monitor?satId`**, an SSE stream of `{ <taskId>: TaskStateVo }` | Already used, through the separate route `/backend-stream/task/monitor`. |
| **`GET /task/list` now documents `TaskVo`** = `Task` + `state: TaskState` + `predecessorTasks: PredecessorTask[] {id, name}` | Matches what the probe found. `predecessorIdsFromBackend` reads `{id}` objects. ✅ |
| **`TaskState` enum = `COMPLETED`, `PendingDispatch`, `PAUSED`, `RUNNING`** (mixed casing, only 4 values) | All four map correctly through `executionStatusFromBackend`/`isWaitingState`: COMPLETED→succeeded, PAUSED→interrupted, RUNNING→running, PendingDispatch→waiting. ✅ |
| **`TaskStateVo { taskState, total, events: EventStatus[] }`**, `EventStatus { serial, code, name, endTime, executionStatus, executionResult }` | `parseLive` reads `taskState`, `events`, `name`, `endTime`, `executionStatus` and `executionResult`. It ignores `serial` and `code`. ✅ (see note 3) |
| `ExecutorControlTypeEnum = Start, Pause, Stop` | Same as before. The app maps Start→Start, Stop→Pause, Continue→Start, End→Stop. |

All 16 endpoints are either allowed by the proxy (`server/utils/backendProxy.ts`, 15 entries) or served by the stream route
(`/task/monitor`). Nothing in the contract is missing from the app, and the app calls nothing that the contract lacks.

## Findings

1. **`UserAuth` includes `password` and `token`.** The proxy passes `GET /auth/currentUser` through to the page unchanged. If the
   backend fills in `token`, page scripts can read it, which defeats the httpOnly cookie. If it fills in `password`, that is
   worse. **Fix in the proxy:** remove `token` and `password` from `/auth/currentUser` responses, just as `/auth/login` already
   blanks the token. Also ask the backend to stop returning them.
2. **There is no failed or ended state.** `TaskState` has no FAILED, STOPPED or ENDED. Ask the backend these questions:
   - Does a task whose step fails end as `COMPLETED` (with `executionStatus: false` on the event)?
   - What state follows `controlType: Stop`?

   Until then, a failed task shows as *succeeded* in the app's status, while its failed stage still shows red in the feedback
   dialog.
3. **Event order.** `EventStatus.serial` exists, but the app relies on the order of the array. Sort by `serial` when it is
   present (a small change in `withEvents`, `app/utils/planning/live.ts`).
4. **Stream framing.** Apifox shows the SSE body as an *array* of maps (`Flux<Map<…>>`). `parseLive` accepts one map per
   `data:` line and ignores arrays. That is correct if each SSE event carries one map, which is the usual Spring behavior.
   Confirm it on the real stream. If an event carries an array, every update would be dropped silently.
5. **Still undocumented:**
   - The meaning of `code` (200 = success, 400 = business error is only observed).
   - The response when a task has no position.
   - How to delete a position.
   - `TaskStateVo.total`, which the app does not use.

   The `/task/control` description is empty.
6. **The stand-in backend is behind.** `server/utils/fakeBackend.ts` has no `/task/monitor` and no `state`/`predecessorTasks`
   for this enum, so the live stream can't be tested locally (it also causes the log flapping noted in PROJECT-ANALYSIS.md §4).

7. **Prerequisites are never returned (confirmed on 10.0.0.2, 2026-12-01).** Two `__probe__` tasks were created on satellite
   `test`, B with `predecessorTaskIds: [A]` (HTTP 200, `code 200`). After the create, after an update with the id, and after a
   schedule, `GET /task/list` returned `predecessorTasks: []` for both. Both probe tasks were deleted afterwards. The app now
   ignores an empty list instead of clearing known links, and falls back to the saved monitoring plan's links. **Ask the backend
   team:** are prerequisites stored, and why does `/task/list` not return them? Until that's fixed, links exist only in the
   browser where they were made.
8. **`POST /task/save` now requires `testItemId`.** Without one it answers HTTP 202 with `code 400, "未绑定测项项目"`. The
   contract doesn't say so. The app's New Test Task dialog treats the test item as optional; make it required in backend mode.
9. **`GET /auth/currentUser` returns the plaintext `password` and the `token`** for a real account (seen 2026-12-01). The proxy
   passes both to the page, and `NUXT_BACKEND_DEBUG` prints them. See finding 1.

## Refresh

```bash
cd task-planning-app
apifox export --project 9042939 --format openapi --oas-version 3.0 --output docs/integration/apifox/openapi.json
```
