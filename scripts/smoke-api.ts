// Run (with the dev or production server up): node scripts/smoke-api.ts [baseUrl]   default http://localhost:3003
// Exercises every simulated endpoint over real HTTP and checks status codes, the JSON error envelope and headers.
import assert from 'node:assert/strict'

const BASE = (process.argv[2] ?? 'http://localhost:3003').replace(/\/$/, '')
type Json = Record<string, any>

async function call(method: string, path: string, body?: unknown): Promise<{ status: number, body: any, headers: Headers }> {
  const response = await fetch(`${BASE}${path}`, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers }
}
const seg = (d: string, a: string, b: string) => ({ start: `${d}T${a}:00+08:00`, end: `${d}T${b}:00+08:00` })

// A fixed "today" (a Thursday) makes the seed identical on every run.
let r = await call('POST', '/api/_mock/reset', { today: '2026-11-12' })
assert.deepEqual([r.status, r.body.today, r.body.tasks], [200, '2026-11-12', 6])

r = await call('GET', '/api/satellites');                 assert.deepEqual([r.status, r.body.length], [200, 3])
assert.match(r.headers.get('content-type') ?? '', /application\/json/)
r = await call('GET', '/api/calendar');                   assert.deepEqual([r.status, r.body.timeZone], [200, 'Asia/Singapore'])
r = await call('GET', '/api/equipment');                  assert.deepEqual([r.status, r.body.length], [200, 8])
r = await call('GET', '/api/equipment/maintenance?from=2026-11-19&to=2026-11-25'); assert.deepEqual([r.status, r.body.length], [200, 1])
r = await call('GET', '/api/equipment/maintenance?from=soon');       assert.deepEqual([r.status, r.body.error.code], [400, 'INVALID_REQUEST'])
r = await call('GET', '/api/strategy');                   assert.deepEqual([r.status, r.body.workStart], [200, '09:00'])

r = await call('GET', '/api/tasks');                      assert.deepEqual([r.status, r.body.length], [200, 6])
r = await call('GET', '/api/tasks?satelliteId=sat-b&status=failed'); assert.deepEqual([r.body.map((t: Json) => t.id)], [['B-1']])
r = await call('GET', '/api/tasks/A-1');                  assert.deepEqual([r.status, r.body.status, r.body.version], [200, 'running', 1])
r = await call('GET', '/api/tasks/Z-9');                  assert.deepEqual([r.status, r.body.error.code], [404, 'NOT_FOUND'])

r = await call('POST', '/api/tasks', { satelliteId: 'sat-c', name: 'Battery test', plannedHours: 27 })
assert.deepEqual([r.status, r.body.id, r.headers.get('location')], [201, 'C-1', '/api/tasks/C-1'])
r = await call('POST', '/api/tasks', { satelliteId: 'sat-c', name: '', plannedHours: 27 }); assert.deepEqual([r.status, r.body.error.code], [400, 'INVALID_REQUEST'])
r = await call('POST', '/api/tasks', { satelliteId: 'nope', name: 'x', plannedHours: 9 }); assert.deepEqual([r.status, r.body.error.code], [422, 'RULE_VIOLATION'])

r = await call('PUT', '/api/tasks/C-1/relations', { expectedVersion: 1, predecessors: [] }); assert.deepEqual([r.status, r.body.relationsConfigured, r.body.version], [200, true, 2])
r = await call('PUT', '/api/tasks/C-1/relations', { expectedVersion: 1, predecessors: [] }); assert.deepEqual([r.status, r.body.error.code, r.body.error.details], [409, 'VERSION_CONFLICT', { currentVersion: 2 }])
r = await call('PUT', '/api/tasks/C-1/schedule', { expectedVersion: 2, equipment: 'Device E', segments: [seg('2026-11-16', '09:00', '18:00')] })
assert.deepEqual([r.status, r.body.status, r.body.start, r.body.version], [200, 'pending_dispatch', '2026-11-16T09:00:00+08:00', 3])
r = await call('PUT', '/api/tasks/C-1/schedule', { expectedVersion: 3, equipment: 'Device E', segments: [seg('2026-11-16', '09:10', '18:00')] }); assert.deepEqual([r.status, r.body.error.code], [422, 'RULE_VIOLATION'])

r = await call('PUT', '/api/strategy', { nodeOverdueDays: 3, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '18:00' }); assert.deepEqual([r.status, r.body.impact.needsRepublish], [200, false])
r = await call('PUT', '/api/strategy', { nodeOverdueDays: 99 });  assert.deepEqual([r.status, r.body.error.code], [422, 'RULE_VIOLATION'])

r = await call('GET', '/api/plans/published');            assert.deepEqual([r.status, r.body.version], [200, 1])
r = await call('POST', '/api/plans/published', { baseVersion: 0 }); assert.deepEqual([r.status, r.body.error.code], [409, 'VERSION_CONFLICT'])
r = await call('POST', '/api/plans/published', { baseVersion: 1 }); assert.deepEqual([r.status, r.body.version], [201, 2])

r = await call('GET', '/api/execution/lines');            assert.deepEqual(r.body.map((l: Json) => [l.headTaskId, l.state]), [['A-1', 'running'], ['B-1', 'failed']])
const runId = r.body[0].runId as string
assert.match(runId, /^execution:2026-11-12:/)
r = await call('POST', `/api/execution/lines/${encodeURIComponent(runId)}/commands`, { action: 'start' }); assert.deepEqual([r.status, r.body.error.code], [422, 'COMMAND_REJECTED'])
r = await call('POST', `/api/execution/lines/${encodeURIComponent(runId)}/commands`, { action: 'pause' }); assert.deepEqual([r.status, r.body.accepted, r.body.state], [200, true, 'paused'])
r = await call('POST', '/api/execution/lines/nope/commands', { action: 'end' }); assert.deepEqual([r.status, r.body.error.code], [404, 'NOT_FOUND'])

r = await call('GET', '/api/feedback?taskId=A-1');        assert.deepEqual([r.status, r.body.stages.length], [200, 6])
r = await call('GET', '/api/feedback?taskId=A-2');        assert.deepEqual([r.status, r.body.error.code], [404, 'NO_FEEDBACK'])
r = await call('GET', '/api/feedback');                   assert.equal(r.status, 400)
r = await call('POST', '/api/feedback', { taskId: 'A-1', report: { taskStatus: 'succeeded', stages: [{ id: 's1', name: 'Run', status: 'succeeded' }] } }); assert.deepEqual([r.status, r.body.accepted], [200, true])

r = await call('POST', '/api/_mock/reset', {});           assert.equal(r.status, 200)
console.log(`All endpoint smoke checks passed against ${BASE}`)
