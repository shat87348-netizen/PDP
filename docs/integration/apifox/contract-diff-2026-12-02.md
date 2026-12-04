# Apifox contract changes on 2026-12-02

Source: Apifox project 9042939, read with the `apifox` CLI. Edit times come from each endpoint's and data model's `updatedAt`.
Fields were compared between [openapi-2026-12-01.json](openapi-2026-12-01.json) and [openapi.json](openapi.json) (today).

## Edit history

| Date (UTC) | What changed |
|---|---|
| **2026-12-02 00:59** | Data models `Task`, `TaskVo`, `TaskDto`, `TaskScheduleDto`, `GlobalConfig` (below) |
| 2026-11-25 07:58 | Data models `TaskStateVo`, `EventStatus`, `SpecificationNode` |
| 2026-11-16 03:33 | Endpoint `GET /task/monitor` added (live status stream) |
| 2026-11-13 | Everything else (first import); `PUT /task/control` and its models at 05:21, `TaskState`/`PredecessorTask`/`SatTaskVo` at 08:21 |

No endpoint has changed since 16 Nov, and none was added or removed. Today's change touches data models only, so every
endpoint that uses them changes too: `GET /task/list`, `POST /task/save`, `POST /task/{id}/schedule`, `GET`/`POST /globalConfig`.

## Today's change: two new fields

| Field | Type | Added to | Description in Apifox |
|---|---|---|---|
| `startTime` | `LocalTime` (`"HH:mm:ss"`) | `Task`, `TaskVo`, `TaskDto`, `TaskScheduleDto` | none |
| `timeInterval` | integer | `Task`, `TaskVo`, `TaskDto`, `GlobalConfig` | none |

Nothing was removed or renamed.

**The live backend (10.0.0.2) already returns them:**
- `GET /globalConfig`: `timeInterval: 900`. Every other setting is still `null`.
- `GET /task/list`: most tasks have `timeInterval: 30, startTime: null`. One task, `卫星加电程序_W8G5M2` (2026-12-02), has
  `startTime: "08:50:00", timeInterval: null`.

**What they probably mean (to confirm):**
- `startTime`: the time of day a task starts, next to `startDate`. Until now the backend only knew a task's date, and the times
  set in the workbench and monitor existed only in the browser. `08:50:00` is not on the app's 30-minute grid.
- `timeInterval`: unclear. `30` on tasks matches the app's 30-minute step. `900` globally could be 900 seconds (15 minutes) or
  900 minutes. It is filled on the tasks without a `startTime` and empty on the one with a `startTime`.

## Effect on the app (version 20261201-2)

- **Reading: no effect.** The app ignores fields it doesn't know.
- **Writing: possible data loss, to verify.** These calls send a full object without the new fields:

  | Call | When the app makes it | Could clear |
  |---|---|---|
  | `POST /task/save` (`taskToBackend`) | Saving prerequisites; creating a task | the task's `startTime`, `timeInterval` |
  | `POST /task/{id}/schedule` (`{ startDate }` only) | Dropping a task on a date; Complete Arrangement; workbench and monitor date changes | the task's `startTime` |
  | `POST /globalConfig` (`strategyToBackend`) | Saving the Strategy dialog | the global `timeInterval` (900) |

  If the backend replaces the record rather than merging it, using the app wipes values set by another client.

## Questions for the backend team

1. What is `startTime`? Should the app send the start time it computes (workbench / monitor), aligned to 30 minutes?
2. What is `timeInterval`, and in which unit? Why is it `30` on tasks and `900` globally, and empty when `startTime` is set?
3. Do `/task/save`, `/task/{id}/schedule` and `/globalConfig` clear fields left out of the body, or keep them?
4. Will the backend use `startTime` itself (for example to start a task at that time)?
5. Please add descriptions to the new fields in Apifox.

## Suggested next steps in the app

1. **Protect the new fields now.** Send back the `startTime` and `timeInterval` the backend last returned on every task save
   and schedule call, and `timeInterval` on strategy saves. This is safe whatever the answers are.
2. **Once (1) is answered:** send the workbench/monitor start time as `startTime`, and read it back. Then task times survive a
   reload and work across browsers, which today only dates do.
