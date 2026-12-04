// Run with the app started in backend mode against the stand-in:
//   NUXT_BACKEND_URL=http://localhost:3003/fake-backend NUXT_PUBLIC_BACKEND_ENABLED=true npm run dev
//   node scripts/smoke-backend.ts [baseUrl]
// Exercises sign-in, the session cookie, satellites, strategy and the page guard over real HTTP, through the proxy.
import assert from 'node:assert/strict'

const BASE = (process.argv[2] ?? 'http://localhost:3003').replace(/\/$/, '')
let cookie = ''
async function call(method: string, path: string, body?: unknown, extra: RequestInit = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method, redirect: 'manual', ...extra,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* html */ }
  return { status: response.status, json, headers: response.headers, text }
}
const setCookies = (h: Headers) => h.getSetCookie?.() ?? []

// 1. nothing works without a session
let r = await call('GET', '/backend/satellite/all')
assert.deepEqual([r.status, r.json.error.code], [401, 'UNAUTHENTICATED'])
r = await call('GET', '/')
assert.equal(r.status, 302, 'the page guard redirects a visitor without a session')
assert.match(r.headers.get('location') ?? '', /^\/login/)
r = await call('GET', '/login')
assert.equal(r.status, 200, 'the sign-in page is open')

// 2. a refused login: HTTP 200, code 400, and no cookie
r = await call('POST', '/backend/auth/login', { userName: 'nobody', password: 'x', sso: false })
assert.deepEqual([r.status, r.json.code, r.json.msg], [200, 400, '账号不存在'])
assert.equal(setCookies(r.headers).length, 0)
r = await call('POST', '/backend/auth/login', { userName: 'demo', password: 'nope', sso: false })
assert.deepEqual([r.status, r.json.code], [200, 400])

// 3. a successful login sets an httpOnly cookie, and the page never receives the token
r = await call('POST', '/backend/auth/login', { userName: 'demo', password: 'demo', sso: false })
assert.deepEqual([r.status, r.json.code, r.json.data], [200, 200, ''], 'the token is blanked in the body')
const set = setCookies(r.headers).find(c => c.startsWith('backend-token='))
assert.ok(set, 'a session cookie is set')
assert.match(set!, /HttpOnly/i)
assert.match(set!, /SameSite=Lax/i)
assert.doesNotMatch(r.text, /[0-9a-f]{32}/, 'the token is nowhere in the response body')
cookie = set!.split(';')[0]!

// 4. the session works
r = await call('GET', '/backend/auth/currentUser')
assert.deepEqual([r.json.data.userName, r.json.data.commander], ['demo', true])
assert.equal('password' in r.json.data, false)
r = await call('GET', '/')
assert.equal(r.status, 200, 'with a session the app page is served')
r = await call('GET', '/backend/satellite/all')
assert.deepEqual(r.json.data.map((s: any) => s.code), ['A', 'B', 'C'])

// 5. strategy: read, save, refused save
r = await call('GET', '/backend/globalConfig')
const cfg = r.json.data
assert.deepEqual([cfg.workStartTime, cfg.workEndTime, cfg.taskBuffer], ['09:00:00', '18:00:00', 1])
r = await call('POST', '/backend/globalConfig', { ...cfg, workEndTime: '17:00:00', taskBuffer: 2 })
assert.deepEqual([r.json.code, r.json.data.workEndTime], [200, '17:00:00'])
r = await call('POST', '/backend/globalConfig', { ...cfg, nodeOverdue: 99 })
assert.deepEqual([r.status, r.json.code], [200, 400])
r = await call('GET', '/backend/globalConfig')
assert.deepEqual([r.json.data.workEndTime, r.json.data.taskBuffer, r.json.data.nodeOverdue], ['17:00:00', 2, 3], 'a refused save keeps the saved values')
await call('POST', '/backend/globalConfig', cfg)                        // put it back

// 6. only the documented calls pass through the proxy
r = await call('GET', '/backend/admin/users')
assert.equal(r.status, 404)
r = await call('PUT', '/backend/task/control', { taskId: 'T0001', satId: 'sat-a', controlType: 'Start' })
assert.equal(r.json.code, 200, 'task control passes through the proxy')
r = await call('PUT', '/backend/task/control', { taskId: 'T0001', satId: 'sat-a', controlType: 'Pause' })
assert.equal(r.json.code, 200)
r = await call('PUT', '/backend/task/control', { taskId: 'T0001', satId: 'sat-a', controlType: 'Start' })
assert.equal(r.json.code, 200, 'a paused task continues')
r = await call('PUT', '/backend/task/control', { taskId: 'T0001', satId: 'sat-a', controlType: 'Start' })
assert.equal(r.json.code, 400, 'the backend refusal comes through unchanged')
// 6a. the run state and the prerequisites come through the proxy, and an empty 202 is told apart from a broken answer
r = await call('GET', '/backend/task/list')
const seen = (r.json.data as Array<{ tasks: Array<{ id: string, state: string, predecessorTasks: Array<{ id: string }> }> }>).flatMap(g => g.tasks)
assert.deepEqual(seen.map(t => [t.id, t.state, t.predecessorTasks.map(p => p.id)]), [['T0001', 'Running', []], ['T0002', 'PendingArrangement', ['T0001']], ['T0003', 'PendingDispatch', []]])
r = await call('GET', '/backend/testSpecification/tree?satId=sat-a&keyword=__pending')
assert.deepEqual([r.status, r.json], [202, { accepted: true, status: 202 }], 'a success with no body arrives as "accepted"')
r = await call('GET', '/backend/testSpecification/tree?satId=sat-a')
assert.equal(r.json.code, 200, 'the normal tree is unaffected')

// 6b. tasks through the proxy
r = await call('GET', '/backend/task/list')
const groups = r.json.data as Array<{ satId: string, tasks: Array<{ id: string }> }>
assert.deepEqual(groups.map(g => [g.satId, g.tasks.length]), [['sat-a', 2], ['sat-b', 1], ['sat-c', 0]])
assert.equal(JSON.stringify(groups).includes('predecessorTaskIds'), false, 'tasks come back without prerequisites')
r = await call('GET', '/backend/task/list?satIds=sat-b&satIds=sat-c')
assert.deepEqual(r.json.data.map((g: any) => g.satId), ['sat-b', 'sat-c'], 'a repeated query key reaches the backend')
r = await call('POST', '/backend/task/save', { satId: 'sat-c', name: 'Battery test', duration: 3, startDate: null, predecessorTaskIds: [] })
const made = r.json.data
assert.deepEqual([r.json.code, made.id, made.duration], [200, 'T0004', 3])
r = await call('POST', '/backend/task/save', { ...made, name: 'Battery test 2', predecessorTaskIds: [] })
assert.deepEqual([r.json.code, r.json.data.id, r.json.data.name], [200, 'T0004', 'Battery test 2'])
r = await call('POST', `/backend/task/${made.id}/schedule`, { startDate: '2026-12-01' })
assert.equal(r.json.data.startDate, '2026-12-01')
r = await call('POST', `/backend/task/${made.id}/unschedule`)
assert.equal(r.json.data.startDate, null)
r = await call('POST', '/backend/task/save', { satId: 'sat-c', name: '', duration: 1 })
assert.deepEqual([r.status, r.json.code], [200, 400], 'a refusal is HTTP 200 with code 400')
r = await call('POST', `/backend/task/T9999/schedule`, { startDate: '2026-12-01' })
assert.equal(r.json.code, 400)
r = await call('DELETE', '/backend/task/T0001')
assert.equal(r.json.code, 400, 'T0001 has a dependent')
r = await call('DELETE', `/backend/task/${made.id}`)
assert.deepEqual([r.status, r.json.code], [200, 200])
r = await call('GET', '/backend/task/list')
assert.equal(r.json.data.flatMap((g: any) => g.tasks).length, 3)
r = await call('DELETE', '/backend/task/save')
assert.equal(r.status, 404, 'the proxy does not treat save as a task id')

// 6c. block positions through the proxy
r = await call('GET', '/backend/task/position?taskId=T0003&moduleType=TaskManage')
assert.deepEqual([r.json.code, r.json.data], [200, null], 'nothing saved yet reads as null')
r = await call('POST', '/backend/task/position/save', { taskId: 'T0003', moduleType: 'TaskManage', x: 20770.5, y: 120 })
assert.deepEqual([r.status, r.json.code], [200, 200])
r = await call('POST', '/backend/task/position/save', { taskId: 'T0003', moduleType: 'TaskMonitor', x: 0, y: 60 })
r = await call('GET', '/backend/task/position?taskId=T0003&moduleType=TaskManage')
assert.deepEqual([r.json.data.x, r.json.data.y], [20770.5, 120], 'decimals survive')
r = await call('GET', '/backend/task/position?taskId=T0003&moduleType=TaskMonitor')
assert.equal(r.json.data.y, 60)
r = await call('POST', '/backend/task/position/save', { taskId: 'T0003', moduleType: 'Other', x: 1, y: 1 })
assert.deepEqual([r.status, r.json.code], [200, 400])
r = await call('GET', '/backend/task/position?taskId=T9999&moduleType=TaskManage')
assert.equal(r.json.code, 400)

// 7. signing out ends the session
r = await call('POST', '/backend/auth/logout')
assert.equal(r.json.code, 200)
assert.ok(setCookies(r.headers).some(c => /^backend-token=;|^backend-token=deleted|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)), 'the cookie is cleared')
r = await call('GET', '/backend/auth/currentUser')
assert.equal(r.status, 401, 'the old token no longer works')
cookie = ''
r = await call('GET', '/')
assert.equal(r.status, 302)

console.log(`All backend-mode smoke checks passed against ${BASE}`)
