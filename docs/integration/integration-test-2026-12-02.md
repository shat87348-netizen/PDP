# Integration test with the backend, 2026-12-02

Backend: `http://10.0.0.2:8050` (Apifox project 9042939, contract as of 2026-12-02 00:59 UTC). App: development server on
`localhost:3003` with real sign-in. Write tests used the shared development token (`tester`) on satellite `test` (测试卫星),
with temporary `__probe__` tasks that were deleted afterwards. No run controls were sent.

## Automated

| Check | Result |
|---|---|
| `npm run check` (planning rules) | pass |
| `npm run check:backend` (adapter) | pass |
| `npm run check:i18n` | pass (279 screen texts, 115 messages) |
| `nuxt typecheck` | pass |
| `npm run probe:backend` (read-only: sign-in, strategy, satellites, tasks, states, specification tree) | pass: everything read matches the adapter |

## Backend writes (API level, probe tasks)

| # | Check | Result |
|---|---|---|
| 1 | Specification tree of `test` gives a test item | pass (`卫星常用程序`) |
| 2 | `POST /task/save` without id creates a task and returns it with its id | pass |
| 3 | Create a task with a prerequisite | pass |
| 4 | **`/task/list` returns the prerequisite** (`predecessorTasks: [{ id, name }]`) | **pass (fixed on the backend since 2026-12-01)** |
| 5 | Saving an empty prerequisite list clears them | pass |
| 6 | Setting them again is stored | pass |
| 7 | `POST /task/{id}/schedule` sets the date | pass |
| 8 | Scheduling keeps prerequisites | pass |
| 9 | `startTime` can be saved with `/task/save` | pass (`09:30:00`) |
| 10 | Scheduling with only `startDate` keeps `startTime` | pass |
| 11 | `/schedule` can set `startTime` | pass (`10:00:00`) |
| 12 | `/task/save` without `startTime` keeps it | pass |
| 13 | `POST /task/{id}/unschedule` clears the date (and `startTime`) | pass |
| 14 | Position saved and read back (`TaskManage`) | pass |
| 15 | A task with no saved position reads as `{ x: null, y: null }` | pass |
| 16 | Deleting a task another task depends on | allowed (`code 200`); the dependent's `predecessorTasks` becomes `[]` |
| 17 | `/task/save` and `/schedule` without `timeInterval` keep it | pass (`30` stays `30`) |

**What this settles:**
- **The backend merges a save; it doesn't replace the record.** Fields left out of `/task/save` or `/schedule` are kept, so
  the app does not erase `startTime` or `timeInterval` set by another client. The risk noted in
  [contract-diff-2026-12-02.md](apifox/contract-diff-2026-12-02.md) does not apply.
- **Prerequisites now round-trip**, so links are shared across browsers and servers.
- **Deleting a task that others depend on is not refused.** The backend removes the link; the app does the same locally.

## Follow-ups for the app

1. **Undo the prerequisite workaround from 2026-12-01.** It was added because the backend always returned an empty list. Now
   that the backend is right, the workaround is wrong in one case: when prerequisites are cleared in browser X, browser Y keeps
   (and draws) the old links after a reload. That's because it ignores the empty list and falls back to its saved monitoring
   plan. The fix: the backend's list wins again, including an empty one.
2. **Optionally use `startTime`:** the backend stores a task's start time, so the workbench/monitor time could be sent and read
   back. Then task times would work across browsers. Still to agree with the backend team: units of `timeInterval`, alignment
   to 30 minutes.

## Still to test

- In the UI, signed in as a real user (the browser pane needs its own sign-in): board, arrows, strategy, equipment, monitor
  month and day views, live indicator.
- Run controls (Run, Stop, Continue, End, Reload) and the live stream during a run. These drive test equipment, so a real task
  must be chosen and each action confirmed.
- `POST /globalConfig` (shared strategy). Not written, to leave the shared configuration alone.
