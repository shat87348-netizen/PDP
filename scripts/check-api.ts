// Run: node scripts/check-api.ts  - exercises the simulated API in-process (no server needed).
import assert from 'node:assert/strict'
import { ApiError } from '../server/utils/apiError.ts'
import { createMockStore, type MockStore } from '../server/utils/mockStore.ts'
import * as api from '../server/utils/mockApi.ts'

const NOW = new Date('2026-11-12T01:00:00Z')       // Thursday 09:00 Singapore
const fresh = (): MockStore => createMockStore('2026-11-12', NOW)
const call = <T>(fn: () => api.ApiResult): { status: number, body: T } => ({ status: fn().status, body: fn().body as T })
const fails = (fn: () => unknown, status: number, code: string, text?: RegExp) => assert.throws(fn, (e: unknown) => e instanceof ApiError && e.status === status && e.code === code && (!text || text.test(e.message)))
type Task = Record<string, any>

let s = fresh()
// reference data
assert.deepEqual((api.listSatellites(s).body as Array<{ id: string }>).map(x => x.id), ['sat-a', 'sat-b', 'sat-c'])
const cal = api.getCalendar(s).body as Record<string, any>
assert.deepEqual([cal.timeZone, cal.utcOffset, cal.defaultWorkingHours], ['Asia/Singapore', '+08:00', { start: '09:00', end: '18:00' }])
assert.ok(cal.holidays.every((h: { date: string }) => /^\d{4}-\d{2}-\d{2}$/.test(h.date)))
const eq = api.listEquipment(s).body as Array<Record<string, any>>
assert.equal(eq.length, 8)
assert.equal(eq.find(d => d.id === 'Device H')!.inAutoAllocationPool, false)
assert.deepEqual(eq.filter(d => d.bookedToday.length).map(d => d.id).sort(), ['Device A', 'Device B'], 'devices with work today')
assert.equal((api.listMaintenance(s, {}).body as unknown[]).length, 2)
assert.equal((api.listMaintenance(s, { from: '2026-11-19', to: '2026-11-30' }).body as unknown[]).length, 1)
assert.equal((api.listMaintenance(s, { from: '2027-01-01' }).body as unknown[]).length, 0)
fails(() => api.listMaintenance(s, { from: 'soon' }), 400, 'INVALID_REQUEST')

// tasks
const tasks = api.listTasks(s, {}).body as Task[]
assert.deepEqual(tasks.map(t => t.id), ['A-1', 'A-2', 'A-3', 'A-4', 'B-1', 'B-2'])
assert.equal((api.listTasks(s, { satelliteId: 'sat-b' }).body as Task[]).length, 2)
assert.deepEqual((api.listTasks(s, { status: 'running' }).body as Task[]).map(t => t.id), ['A-1'])
assert.deepEqual((api.listTasks(s, { status: 'failed' }).body as Task[]).map(t => t.id), ['B-1'])
fails(() => api.listTasks(s, { status: 'bogus' }), 400, 'INVALID_REQUEST')
const a1 = api.getTask(s, 'A-1').body as Task
assert.deepEqual([a1.status, a1.version, a1.arranged, a1.feedback.stages.length], ['running', 1, true, 6])
assert.match(a1.start, /^2026-11-12T09:00:00\+08:00$/)
assert.equal((api.getTask(s, 'A-4').body as Task).relationsConfigured, false)
assert.equal((api.getTask(s, 'A-3').body as Task).milestone, '2026-11-26')
fails(() => api.getTask(s, 'Z-9'), 404, 'NOT_FOUND')

// create
const created = api.postTask(s, { satelliteId: 'sat-c', name: 'Battery test', plannedHours: 27 }, NOW)
assert.equal(created.status, 201)
assert.equal(created.headers!.Location, '/api/tasks/C-1')
assert.deepEqual([(created.body as Task).id, (created.body as Task).status, (created.body as Task).plannedWorkHours, (created.body as Task).version], ['C-1', 'pending_arrangement', 27, 1])
fails(() => api.postTask(s, { satelliteId: 'nope', name: 'x', plannedHours: 9 }), 422, 'RULE_VIOLATION', /valid satellite/)
fails(() => api.postTask(s, { satelliteId: 'sat-a', name: ' ', plannedHours: 9 }), 400, 'INVALID_REQUEST')
fails(() => api.postTask(s, { satelliteId: 'sat-a', name: 'x', plannedHours: 1.5 }), 400, 'INVALID_REQUEST')
fails(() => api.postTask(s, 'text'), 400, 'INVALID_REQUEST')

// relations: optimistic concurrency, cycles, explicit "none"
let r = api.putRelations(s, 'C-1', { expectedVersion: 1, predecessors: [] })
assert.deepEqual([(r.body as Task).relationsConfigured, (r.body as Task).predecessors, (r.body as Task).version], [true, [], 2])
fails(() => api.putRelations(s, 'C-1', { expectedVersion: 1, predecessors: [] }), 409, 'VERSION_CONFLICT')
try { api.putRelations(s, 'C-1', { expectedVersion: 1, predecessors: [] }) } catch (e) { assert.deepEqual((e as ApiError).details, { currentVersion: 2 }) }
fails(() => api.putRelations(s, 'A-1', { expectedVersion: 1, predecessors: ['A-3'] }), 422, 'RULE_VIOLATION', /cycle|running/)
fails(() => api.putRelations(s, 'A-4', { expectedVersion: 1, predecessors: ['B-1'] }), 422, 'RULE_VIOLATION', /same satellite/)
fails(() => api.putRelations(s, 'A-4', { expectedVersion: 1 }), 400, 'INVALID_REQUEST')
fails(() => api.putRelations(s, 'Z-9', { expectedVersion: 1, predecessors: [] }), 404, 'NOT_FOUND')
const a4 = api.putRelations(s, 'A-4', { expectedVersion: 1, predecessors: ['A-3'] })
assert.deepEqual((a4.body as Task).predecessors, ['A-3'])

// schedule
const seg = (d: string, a: string, b: string) => ({ start: `${d}T${a}:00+08:00`, end: `${d}T${b}:00+08:00` })
const sched = api.putSchedule(s, 'C-1', { expectedVersion: 2, equipment: 'Device E', segments: [seg('2026-11-16', '09:00', '18:00')] })
assert.deepEqual([(sched.body as Task).status, (sched.body as Task).equipment, (sched.body as Task).start, (sched.body as Task).version], ['pending_dispatch', 'Device E', '2026-11-16T09:00:00+08:00', 3])
fails(() => api.putSchedule(s, 'C-1', { expectedVersion: 2, equipment: 'Device E', segments: [seg('2026-11-16', '09:00', '18:00')] }), 409, 'VERSION_CONFLICT')
fails(() => api.putSchedule(s, 'C-1', { expectedVersion: 3, equipment: 'Device Z', segments: [seg('2026-11-16', '09:00', '18:00')] }), 422, 'RULE_VIOLATION', /catalog/)
fails(() => api.putSchedule(s, 'C-1', { expectedVersion: 3, equipment: 'Device E', segments: [] }), 422, 'RULE_VIOLATION', /non-empty/)
fails(() => api.putSchedule(s, 'C-1', { expectedVersion: 3, equipment: 'Device E', segments: [seg('2026-11-16', '09:15', '18:00')] }), 422, 'RULE_VIOLATION', /30-minute/)
fails(() => api.putSchedule(s, 'A-1', { expectedVersion: 1, equipment: 'Device A', segments: [seg('2026-11-16', '09:00', '18:00')] }), 422, 'RULE_VIOLATION', /read-only/)
fails(() => api.putSchedule(s, 'C-1', { expectedVersion: 3, segments: [] }), 400, 'INVALID_REQUEST')
// an overtime schedule is accepted (advisory, never rejected) and the plan can still be read
const ot = api.putSchedule(s, 'C-1', { expectedVersion: 3, equipment: 'Device E', segments: [seg('2026-11-14', '10:00', '16:00')] })
assert.equal(ot.status, 200)

// strategy
assert.deepEqual(api.getStrategy(s).body, { nodeOverdueDays: 3, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '18:00' })
const ps = api.putStrategy(s, { nodeOverdueDays: 3, taskBufferDays: 2, skipHolidays: true, workStart: '09:00', workEnd: '17:00' }).body as Record<string, any>
assert.deepEqual([ps.strategy.workEnd, ps.impact.needsRepublish], ['17:00', true])
assert.equal((api.getTask(s, 'A-4').body as Task).plannedWorkHours, 9, 'the planned duration is in hours: it does not change with the working day')
fails(() => api.putStrategy(s, { nodeOverdueDays: 0, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '18:00' }), 422, 'RULE_VIOLATION', /milestone threshold/)
fails(() => api.putStrategy(s, 'x'), 400, 'INVALID_REQUEST')

// published plan
s = fresh()
assert.equal((api.getPublishedPlan(s).body as Record<string, any>).version, 1)
fails(() => api.postPublishedPlan(s, { baseVersion: 0 }), 409, 'VERSION_CONFLICT')
const pub = api.postPublishedPlan(s, { baseVersion: 1 }, NOW)
assert.deepEqual([pub.status, (pub.body as Record<string, any>).version], [201, 2])
fails(() => api.postPublishedPlan(s, { baseVersion: 1 }), 409, 'VERSION_CONFLICT')
fails(() => api.postPublishedPlan(s, {}), 400, 'INVALID_REQUEST')
const none = createMockStore('2026-11-14', NOW)               // Saturday
assert.equal((api.getPublishedPlan(none).body as Record<string, any>).version, 1, 'a weekend seed still publishes')

// execution lines and commands
s = fresh()
const lines = api.listLines(s).body as Array<Record<string, any>>
assert.deepEqual(lines.map(l => [l.headTaskId, l.state, l.allowedActions]), [['A-1', 'running', ['pause', 'end']], ['B-1', 'failed', ['end']]])
const runA = lines[0]!.runId as string
fails(() => api.postCommand(s, runA, { action: 'start' }), 422, 'COMMAND_REJECTED')
fails(() => api.postCommand(s, runA, { action: 'dance' }), 400, 'INVALID_REQUEST')
fails(() => api.postCommand(s, 'execution:nope', { action: 'end' }), 404, 'NOT_FOUND')
const paused = api.postCommand(s, runA, { action: 'pause' }, NOW).body as Record<string, any>
assert.deepEqual([paused.accepted, paused.state, paused.allowedActions, paused.tasks], [true, 'paused', ['resume', 'end'], [{ id: 'A-1', status: 'interrupted' }]])
assert.equal((api.getTask(s, 'A-1').body as Task).version, 2, 'status changes bump the task version')
assert.equal((api.postCommand(s, runA, { action: 'resume' }, NOW).body as Record<string, any>).state, 'running')
const endedBody = api.postCommand(s, runA, { action: 'end' }, NOW).body as Record<string, any>
assert.equal(endedBody.state, 'ended')
fails(() => api.postCommand(s, runA, { action: 'start' }), 422, 'COMMAND_REJECTED')
const noPlan = fresh(); noPlan.state = { ...noPlan.state, monitorPlan: null }
fails(() => api.postCommand(noPlan, 'x', { action: 'start' }), 409, 'NO_PUBLISHED_PLAN')
assert.deepEqual(api.listLines(noPlan).body, [])
fails(() => api.getPublishedPlan(noPlan), 404, 'NO_PUBLISHED_PLAN')

// feedback
s = fresh()
const fb = api.getFeedback(s, { taskId: 'A-1' }).body as Record<string, any>
assert.deepEqual([fb.taskStatus, fb.stages.length], ['running', 6])
fails(() => api.getFeedback(s, { taskId: 'A-2' }), 404, 'NO_FEEDBACK')
fails(() => api.getFeedback(s, { taskId: 'Z-9' }), 404, 'NOT_FOUND')
fails(() => api.getFeedback(s, {}), 400, 'INVALID_REQUEST')
const stages = (st: string[]) => st.map((status, i) => ({ id: `s${i + 1}`, name: `Stage ${i + 1}`, status }))
const pushed = api.postFeedback(s, { taskId: 'A-1', report: { source: 'Test rig', receivedAt: '2026-11-12T05:00:00Z', taskStatus: 'succeeded', stages: stages(['succeeded', 'succeeded']) } }).body as Record<string, any>
assert.deepEqual([pushed.accepted, pushed.taskStatus], [true, 'succeeded'])
assert.equal((api.getTask(s, 'A-2').body as Task).status, 'pending_dispatch')
assert.equal((api.getTask(s, 'A-1').body as Task).feedback.source, 'Test rig')
// a stale "running" report after success cannot reopen the task
assert.equal((api.postFeedback(s, { taskId: 'A-1', report: { taskStatus: 'running', stages: stages(['running']) } }).body as Record<string, any>).taskStatus, 'succeeded')
fails(() => api.postFeedback(s, { taskId: 'A-1', report: { stages: [] } }), 422, 'RULE_VIOLATION', /no stages/)
fails(() => api.postFeedback(s, { taskId: 'Z-9', report: { stages: stages(['succeeded']) } }), 404, 'NOT_FOUND')
fails(() => api.postFeedback(s, { report: {} }), 400, 'INVALID_REQUEST')

// reset
const rs = api.resetMock(s, { today: '2026-11-13' }, NOW)
assert.deepEqual(rs.result.body, { reset: true, today: '2026-11-13', tasks: 6 })
assert.equal(rs.store.today, '2026-11-13')
fails(() => api.resetMock(s, { today: 'later' }), 400, 'INVALID_REQUEST')

// the API never exposes internal slots
const raw = JSON.stringify([api.listTasks(fresh(), {}).body, api.getPublishedPlan(fresh()).body, api.listLines(fresh()).body])
assert.equal(/slot/i.test(raw), false)
// each call returns fresh copies: callers cannot mutate the store
const copy = api.listTasks(s, {}).body as Task[]
copy[0]!.name = 'tampered'
assert.notEqual((api.getTask(s, 'A-1').body as Task).name, 'tampered')

// the OpenAPI document covers every route file, and nothing else
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const routeFiles = (dir: string, base = ''): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? routeFiles(join(dir, e.name), `${base}/${e.name}`) : [`${base}/${e.name}`])
const apiRoot = new URL('../server/api', import.meta.url).pathname
const fromFiles = routeFiles(apiRoot).map((f) => {
  const m = /^(.*)\.(get|post|put|patch|delete)\.ts$/.exec(f)!
  const path = `/api${m[1]!.replace(/\/index$/, '').replace(/\[(\w+)\]/g, '{$1}')}`
  return `${m[2]!.toUpperCase()} ${path}`
}).sort()
const spec = JSON.parse(readFileSync(new URL('../docs/api/openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, unknown>> }
const fromSpec = Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map(m => `${m.toUpperCase()} ${p}`)).sort()
assert.deepEqual(fromSpec, fromFiles, 'docs/api/openapi.json must list exactly the endpoints in server/api (run: npm run docs:api)')
const exampleFiles = readdirSync(new URL('../docs/api/examples', import.meta.url).pathname)
assert.ok(exampleFiles.length >= 20, 'generated examples are present')
for (const f of exampleFiles) JSON.parse(readFileSync(new URL(`../docs/api/examples/${f}`, import.meta.url), 'utf8'))

console.log('All API simulation checks passed')
