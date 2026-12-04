# Debugging with the backend team

Everything the front end needs from the backend is built. **Reads are confirmed against the real backend; writes are not.** This page
is the plan for settling that in one sitting.

## 1. Start

```bash
cd task-planning-app
NUXT_BACKEND_URL=http://10.0.0.2:8050 NUXT_BACKEND_DEBUG=1 npm run dev      # the app, on http://localhost:3003
```

- The backend is **10.0.0.2:8050**. (`10.0.0.3` is the developer's own address on the VPN tunnel: pointing the app there gives "The backend refused the
  connection".) `token: dev` is used, so there is no sign-in.
- The terminal prints one line per backend call, plus the request and response bodies (`NUXT_BACKEND_DEBUG=1`). Keep it on screen
  for the session. A sign-in password and the token are never printed.
- The browser Network tab (filter `backend`) shows the same calls with their JSON; the response headers `x-upstream-url`,
  `x-upstream-status` and `x-upstream-ms` say which backend URL it went to.
- The first `GET /task/list` after a quiet spell took ~19 s once; later calls 0.1 s. The app waits up to 30 s.

## 2. What is confirmed, and what is not

| Call | Used for | Confirmed on the real backend |
|---|---|---|
| `GET /auth/currentUser` | who is signed in | yes (tester, role SA) |
| `GET /globalConfig` | the strategy | yes, but every field is null (even `id`) |
| `GET /satellite/all` | satellites | yes (10) |
| `GET /task/list` | tasks, `state`, `predecessorTasks` | yes |
| `GET /testSpecification/tree?satId=` | test item picker | yes, only for satellite `test` (it has a `serviceAddress`) |
| `POST /task/save` (create, update, prerequisites) | new task, prerequisites | **no** |
| `POST /task/{id}/schedule`, `/unschedule` | drag a block to a date or off it | **no** |
| `DELETE /task/{id}` | delete | **no** |
| `GET /task/position`, `POST /task/position/save` | block positions | **no** |
| `PUT /task/control` | Start / Stop / Continue / End a line | **no** |
| `POST /globalConfig` | save the strategy | **no** |

## 3. Run the write test together

```bash
BACKEND_TOKEN=dev SAT_ID=test npm run probe:writes                        # safe steps
BACKEND_TOKEN=dev SAT_ID=test npm run probe:writes -- --with-control      # also Start/Pause/Start/Stop on a probe task
BACKEND_TOKEN=dev SAT_ID=test npm run probe:writes -- --with-strategy     # also POST /globalConfig (shared configuration)
```

- It creates two tasks named `__probe__ ...` on the satellite, walks them through create, update, schedule, unschedule, prerequisites,
  positions (save, read back, clear), prints every request and answer, and **always deletes the probe tasks at the end**. If a delete
  fails it says which task to remove by hand.
- `--with-control` may reach the satellite's model server: use it only when the backend team is ready.
  `--with-strategy` writes the shared configuration (all null today).
- It ends with a list of what each open question turned out to be: read it out to the team.
- Nothing is sent until you press Enter (`--yes` skips that).

## 4. Questions for the backend team

Items 1 to 6 are answered by the write test; 7 onwards need a person.

1. Does `POST /task/save` without an `id` create a task, and what does it return (the task, or only the id)?
2. Is `0`/`200` the only success `code`? (Reads: 200 is success, 400 is a business error, both with HTTP 200 or 202.)
3. What does `GET /task/position` return for a task with **no** saved position (the app assumes `data: null`)?
4. How can a saved position be removed? The app saves `x = -1` and reads it back as "none".
5. `PUT /task/control`: what do Start, Pause and Stop do, and what state does each leave? Is Start after Pause a "continue"?
   (The app sends Start / Pause / Start / Stop for its Start / Stop / Continue / End.)
6. `POST /globalConfig` with no `id`: does it create the configuration? (Today every field, including `id`, is null.)
7. `duration` is **hours** in the app now (a whole number). Is that what the backend means by it?
8. Which satellite code is the short one: `code` (`11`, `E5`) or `satCode` (`CS121`, `测试`)? The app shows `code`.
9. Which satellites should have a `serviceAddress`? The specification tree answers "model server address not configured" for most,
   and "Host cannot be null" for the one whose address is `"0"`.
10. Why can the first `GET /task/list` take ~19 s?
11. `state`: the app understands `PendingArrangement`, `PendingAllocation`, `PendingDispatch`, `Dispatched`, `Running`, `Interrupted`,
    `Succeeded`, `Failed`, `Cancelled`, `Ended` (only `PendingDispatch` has been seen). What are the real ones?
12. Equipment, device allocation and time segments, the published plan, execution feedback and the holiday calendar have no endpoints.
    Which of them will the backend own?

## 5. When something fails

| What you see | Usually |
|---|---|
| 502 "refused the connection (nothing is listening at ...)" | wrong `NUXT_BACKEND_URL` (not `10.0.0.2:8050`) |
| 502 "did not answer in time" | the backend is slow (first call after idle); wait, or raise `NUXT_BACKEND_TIMEOUT_MS` |
| 502 "closed the connection without answering" | the backend dropped the call: look at the backend's own log |
| 401 "The backend did not accept the development token" | the backend does not accept `dev`: ask for the right token |
| HTTP 200 / 202 with `code: 400` and a message | a business refusal: the message (shown in the app) is the backend's own |
| Network tab: `net::ERR_EMPTY_RESPONSE` on a call to `10.0.0.2` from the page | only with `NUXT_BACKEND_DIRECT=true npm run dev`: your proxy tool captures the traffic (see "Debugging the backend calls" in `backend-integration-analysis.md`) |
| The probe scripts say "CANNOT REACH THE BACKEND ... did not answer (connection timed out)" | `10.0.0.2` does not answer from this Mac. The route to it goes through a VPN-style tunnel, `utun4` (`10.0.0.0/24`; this Mac is `10.0.0.3` on it, and even pinging itself takes ~30 ms because the packet goes through the tunnel software). On 19 Nov the tunnel was up, but `ping 10.0.0.2` lost every packet and nothing answered on port 8050 (it worked on 17 Nov): so the backend machine is off, is not connected to that VPN, or now has another address on it. Ask the backend team for their machine's current address on the VPN and confirm that their service is running |
| The probe scripts say "refused the connection" | the machine answers but nothing listens on port 8050: the backend service is not running |
| Reproduce one call outside the app | `curl -s -H "token: dev" http://10.0.0.2:8050/task/list` |
