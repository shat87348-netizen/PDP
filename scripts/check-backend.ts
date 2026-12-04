// Run: node scripts/check-backend.ts - the adapter layer and the proxy allowlist for the real backend contract.
import assert from 'node:assert/strict'
import { BackendError, boardPositionFromBackend, boardPositionToBackend, CLEARED_POSITION_X, monitorPositionFromBackend, CONTROL_FOR_ACTION, controlRequest, dateFromBackend, monitorPositionToBackend, satelliteFromBackend, strategyFromBackend, strategyToBackend, taskFromBackend, taskToBackend, specTreeFromBackend, findSpecNode, emptySuccess, executionStatusFromBackend, isWaitingState, predecessorIdsFromBackend, timeFromBackend, clockFromBackend, taskIntervalFromBackend, unwrap, type BackendTask } from '../app/utils/backend/mapping.ts'
import { DEFAULT_STRATEGY } from '../app/utils/planning/strategy.ts'
import { buildBackendUrl, describeUpstreamFailure, isAllowedBackendCall } from '../server/utils/backendProxy.ts'
import { createTask } from '../app/utils/planning/tasks.ts'
import { initialState } from '../app/utils/planning/initial.ts'
import { dateOf, dayIndex } from '../app/utils/planning/time.ts'
import { setTaskSchedule } from '../app/utils/planning/workbench.ts'
import { updateRelations } from '../app/utils/planning/arrange.ts'
import type { TestTask } from '../app/types/planning.ts'

const S = { ...DEFAULT_STRATEGY }
const bad = (fn: () => unknown, text: RegExp) => assert.throws(fn, (e: unknown) => e instanceof BackendError && text.test(e.message))
const NOW = new Date('2026-11-13T00:00:00Z')

// envelope
assert.deepEqual(unwrap({ data: [1], code: 0, msg: 'ok' }), [1])
assert.deepEqual(unwrap({ data: { a: 1 }, code: 200, msg: '' }), { a: 1 })
assert.equal(unwrap({ data: null, code: '0' }), null, 'a numeric string code is accepted')
bad(() => unwrap({ data: null, code: 500, msg: 'Task not found' }), /Task not found/)
bad(() => unwrap({ data: null, code: 1001 }), /code 1001/)
bad(() => unwrap(null), /unexpected shape/)
bad(() => unwrap('oops'), /unexpected shape/)
bad(() => unwrap({ data: 1 }), /unexpected shape/)
try { unwrap({ data: null, code: 42, msg: 'x' }) } catch (e) { assert.equal((e as BackendError).code, 42) }

// satellites
assert.deepEqual(satelliteFromBackend({ id: 's1', satCode: 'SAT-01', code: 'A', satName: 'Satellite A' }), { id: 's1', code: 'A', name: 'Satellite A' }, 'code wins over satCode')
assert.deepEqual(satelliteFromBackend({ id: 's1', satCode: 'SAT-01', satName: 'Satellite A' }), { id: 's1', code: 'SAT-01', name: 'Satellite A' })
bad(() => satelliteFromBackend({ id: '', satCode: 'A', satName: 'x' }), /missing/)
bad(() => satelliteFromBackend({ id: 's1', satName: 'x' }), /missing/)
bad(() => satelliteFromBackend({ id: 's1', code: 'A', satName: ' ' }), /missing/)

// times and strategy
for (const [input, out] of [['09:00', '09:00'], ['09:00:00', '09:00'], ['18:30:00.000000000', '18:30']] as const) assert.equal(timeFromBackend(input), out)
for (const input of ['09:15:00', '09:00:30', '9:00', '', null, 900, '24:00:00']) bad(() => timeFromBackend(input), /time|30-minute/i)
const cfg = { id: 7, nodeOverdue: 3, taskBuffer: 1, skipHolidays: true, workStartTime: '09:00:00', workEndTime: '18:00:00', timeInterval: 900 }
assert.deepEqual(strategyFromBackend(cfg), S)
assert.deepEqual(strategyToBackend(S, 7), cfg)
assert.deepEqual(strategyFromBackend(strategyToBackend({ ...S, workEnd: '17:30', taskBufferDays: 0 })), { ...S, workEnd: '17:30', taskBufferDays: 0 }, 'round trip')
assert.equal('id' in strategyToBackend(S), false, 'no id when none is known')
assert.deepEqual(strategyFromBackend({ id: 1, nodeOverdue: null, taskBuffer: null, skipHolidays: null, workStartTime: null, workEndTime: null } as never), S, 'a never-configured backend takes the defaults')
assert.deepEqual(strategyFromBackend({ ...cfg, workEndTime: null } as never), S, 'one unset field takes its default')
bad(() => strategyFromBackend({ ...cfg, workStartTime: '09:15:00' }), /30-minute/)
// task interval: the backend's timeInterval is in seconds (900 = the default 15 minutes)
assert.equal(strategyFromBackend(cfg).taskIntervalMinutes, 15)
assert.equal(strategyFromBackend({ ...cfg, timeInterval: 1800 }).taskIntervalMinutes, 30)
assert.equal(strategyFromBackend({ ...cfg, timeInterval: 0 }).taskIntervalMinutes, 0)
assert.equal(strategyFromBackend({ ...cfg, timeInterval: null }).taskIntervalMinutes, 15, 'unset takes the default')
assert.equal(strategyToBackend({ ...S, taskIntervalMinutes: 20 }).timeInterval, 1200)
for (const v of [-60, 90, 1.5, 'x']) bad(() => strategyFromBackend({ ...cfg, timeInterval: v as number }), /interval/)

// dates
assert.equal(dateFromBackend('2026-11-13'), '2026-11-13')
assert.equal(dateFromBackend('2026-11-13T00:00:00.000Z'), '2026-11-13', 'a datetime is cut to its date, not shifted by a time zone')
assert.equal(dateFromBackend('2026-11-13T23:30:00+08:00'), '2026-11-13')
assert.equal(dateFromBackend(null), null)
assert.equal(dateFromBackend(''), null)
bad(() => dateFromBackend('2026-02-30'), /date/)
bad(() => dateFromBackend('soon'), /date/)
bad(() => dateFromBackend(20261113), /date/)

// tasks
const dto: BackendTask = { id: 'T-1', satId: 's1', testItemId: 'item-9', name: ' Thermal vacuum ', startDate: '2026-11-13', duration: 10 }
const t = taskFromBackend(dto, S, null, NOW)
assert.deepEqual([t.id, t.satelliteId, t.name, t.plannedHours, t.baseSlots, t.requestedDate, t.testItemId, t.status, t.arranged], ['T-1', 's1', 'Thermal vacuum', 10, 20, '2026-11-13', 'item-9', 'pending_arrangement', false])
assert.equal(taskFromBackend({ ...dto, startDate: null }, S, null, NOW).requestedDate, null, 'no start date = not on a lane')
assert.equal(taskFromBackend({ ...dto, testItemId: undefined }, S, null, NOW).testItemId, null)
bad(() => taskFromBackend({ ...dto, duration: 0 }, S), /duration/)
bad(() => taskFromBackend({ ...dto, duration: 1.5 }, S), /duration/)
bad(() => taskFromBackend({ ...dto, duration: null as unknown as number }, S), /duration/)
bad(() => taskFromBackend({ ...dto, id: '' }, S), /missing/)
bad(() => taskFromBackend({ ...dto, name: '  ' }, S), /missing/)
bad(() => taskFromBackend({ ...dto, startDate: 'later' }, S), /date/)
// a refresh keeps what only the app knows, unless the backend moved the task
let local = createTask(initialState(), { satelliteId: 'sat-a', name: 'x', plannedHours: 9 }, NOW).state
local = updateRelations(local, 'A-1', [])
local = setTaskSchedule(local, 'A-1', { equipment: 'Device B', startSlot: dayIndex('2026-11-16') * 48 + 18, durationSlots: 18 })
const mine = local.tasks[0]!
const same = taskFromBackend({ id: 'A-1', satId: 'sat-a', name: 'x', startDate: '2026-11-16', duration: 1 }, S, mine, NOW)
assert.deepEqual([same.equipment, same.segments.length, same.arranged, same.status, same.relationsConfigured], ['Device B', 1, true, 'pending_dispatch', true], 'same date: the local schedule survives')
const moved = taskFromBackend({ id: 'A-1', satId: 'sat-a', name: 'x', startDate: '2026-11-20', duration: 1 }, S, mine, NOW)
assert.deepEqual([moved.equipment, moved.segments, moved.arranged, moved.status, moved.requestedDate, moved.relationsConfigured], [null, [], false, 'pending_arrangement', '2026-11-20', true], 'moved by the backend: schedule dropped, prerequisites kept')
assert.equal(moved.createdAt, mine.createdAt)
const longer = taskFromBackend({ id: 'A-1', satId: 'sat-a', name: 'x', startDate: '2026-11-16', duration: 3 }, S, mine, NOW)
assert.equal(longer.plannedHours, 3, 'the backend decides the planned hours: its duration is in hours')
assert.equal(taskFromBackend({ ...dto, duration: 36 }, S, null, NOW).baseSlots, 72, 'a 36 hour task is 72 half-hour slots (a day of 9 hours would have made it 648)')
// to the backend
const out = taskToBackend({ ...mine, predecessors: ['A-0'], testItemId: 'item-1' } as TestTask)
assert.deepEqual(out, { id: 'A-1', satId: 'sat-a', testItemId: 'item-1', name: 'x', startDate: '2026-11-16', duration: 9, predecessorTaskIds: ['A-0'], startTime: null, timeInterval: 900 })
assert.equal(taskToBackend({ ...mine, startSlot: null, segments: [], requestedDate: '2026-11-18' } as TestTask).startDate, '2026-11-18')
assert.equal(taskToBackend({ ...mine, startSlot: null, segments: [], requestedDate: null } as TestTask).startDate, null)
const dtoOut = taskToBackend(mine)
dtoOut.predecessorTaskIds!.push('Z')
assert.deepEqual(mine.predecessors, [], 'the request is a copy')
assert.equal(dateOf(dayIndex('2026-11-16')), '2026-11-16')
// start time of a lead task (Task.startTime, "HH:mm:ss")
assert.equal(clockFromBackend('08:50:00'), '08:50')
assert.equal(clockFromBackend('08:50'), '08:50')
for (const v of [null, undefined, '', '25:00:00', '8:50', 900]) assert.equal(clockFromBackend(v), null)
assert.equal(taskFromBackend({ ...dto, startTime: '08:50:00' } as BackendTask, S, null, NOW).startTime, '08:50')
assert.equal(taskFromBackend({ ...dto, startTime: null } as BackendTask, S, { ...mine, startTime: '10:00' }, NOW).startTime, null, 'the backend clearing it wins')
assert.equal(taskFromBackend(dto, S, { ...mine, startTime: '10:00' }, NOW).startTime, '10:00', 'a backend that sends no startTime leaves it alone')
assert.equal(taskToBackend({ ...mine, predecessors: [], startTime: '09:30' }).startTime, '09:30:00')
// a task's own interval (Task.timeInterval, seconds like GlobalConfig)
assert.equal(taskIntervalFromBackend(1200), 20)
assert.equal(taskIntervalFromBackend(0), 0)
for (const v of [null, undefined, 30, -60, '1200', 1.5]) assert.equal(taskIntervalFromBackend(v), null, `${String(v)} means the global interval`)
assert.equal(taskFromBackend({ ...dto, timeInterval: 1200 } as BackendTask, S, null, NOW).intervalMinutes, 20)
assert.equal(taskFromBackend({ ...dto, timeInterval: 30 } as BackendTask, S, null, NOW).intervalMinutes, null, 'the old default 30 is not an interval anyone set')
assert.equal(taskFromBackend(dto, S, { ...mine, intervalMinutes: 20 }, NOW).intervalMinutes, 20, 'a backend that sends no timeInterval leaves it alone')
assert.equal(taskToBackend({ ...mine, intervalMinutes: 20 }).timeInterval, 1200)
assert.equal(taskToBackend({ ...mine, intervalMinutes: null }).timeInterval, 900, 'a follow-on task always tells the backend its interval (the strategy\'s)')
assert.equal(taskToBackend({ ...mine, intervalMinutes: null }, 30).timeInterval, 1800)
const leadOut = taskToBackend({ ...mine, predecessors: [], startTime: '09:30', intervalMinutes: 20 })
assert.deepEqual([leadOut.startTime, leadOut.timeInterval], ['09:30:00', null], 'a first task: start time, no interval')
const followOut = taskToBackend({ ...mine, predecessors: ['A-0'], startTime: '09:30' })
assert.deepEqual([followOut.startTime, followOut.timeInterval], [null, 900], 'a follow-on task: interval, no start time')
assert.equal(taskToBackend({ ...mine, plannedHours: 3 }).duration, 3, 'the duration is sent in whole hours')
assert.equal(taskToBackend({ ...mine, startTime: null }).startTime, null, 'a follow-on task sends null, clearing a start time it had as a lead')

// positions and control
assert.deepEqual(boardPositionToBackend('A-1', { dayFrac: 20770.5, y: 120 }), { taskId: 'A-1', moduleType: 'TaskManage', x: 20770.5, y: 120 })
assert.deepEqual(boardPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskManage', x: 20770.5, y: 120 }), { dayFrac: 20770.5, y: 120 })
assert.equal(boardPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskMonitor', x: 1, y: 2 }), null, 'a monitor position is not a board position')
assert.equal(boardPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskManage', x: Number.NaN, y: 2 }), null)
assert.deepEqual(monitorPositionToBackend('A-1', 90), { taskId: 'A-1', moduleType: 'TaskMonitor', x: 0, y: 90 })
// clearing: the backend cannot delete a position, so a cleared one is saved with a sentinel that reads back as "none"
assert.deepEqual(boardPositionToBackend('A-1', null), { taskId: 'A-1', moduleType: 'TaskManage', x: CLEARED_POSITION_X, y: 0 })
assert.equal(boardPositionFromBackend(boardPositionToBackend('A-1', null)), null)
assert.equal(boardPositionFromBackend(null), null, 'no position saved')
assert.equal(boardPositionFromBackend(undefined), null)
assert.equal(boardPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskManage', x: 0, y: 5 }), null)
assert.deepEqual(boardPositionFromBackend(boardPositionToBackend('A-1', { dayFrac: 20770.25, y: 40 })), { dayFrac: 20770.25, y: 40 }, 'round trip')
assert.equal(monitorPositionFromBackend(monitorPositionToBackend('A-1', 90)), 90)
assert.equal(monitorPositionFromBackend(monitorPositionToBackend('A-1', 0)), 0, 'a height of 0 is a real position')
assert.equal(monitorPositionFromBackend(null), null)
assert.equal(monitorPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskManage', x: 1, y: 2 }), null)
assert.equal(monitorPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskMonitor', x: 0, y: Number.NaN }), null)
assert.equal(monitorPositionFromBackend({ taskId: 'A-1', moduleType: 'TaskMonitor', x: 0, y: -5 }), null)
assert.deepEqual(CONTROL_FOR_ACTION, { start: 'Start', pause: 'Pause', resume: 'Start', end: 'Stop', reload: 'Stop' })
assert.equal(controlRequest('A-1', 'sat-a', 'reload').controlType, 'Stop', 'Reload stops a completed task so it can run again')
assert.deepEqual(controlRequest('A-1', 'sat-a', 'end'), { taskId: 'A-1', satId: 'sat-a', controlType: 'Stop' })

// the proxy allows exactly the 15 documented calls
const documented: Array<[string, string]> = [['GET', '/auth/currentUser'], ['POST', '/auth/login'], ['POST', '/auth/logout'], ['GET', '/globalConfig'], ['POST', '/globalConfig'], ['GET', '/satellite/all'], ['GET', '/task/list'], ['GET', '/task/position'], ['POST', '/task/position/save'], ['POST', '/task/save'], ['DELETE', '/task/T-1'], ['POST', '/task/T-1/schedule'], ['POST', '/task/T-1/unschedule'], ['GET', '/testSpecification/tree'], ['PUT', '/task/control']]
for (const [m, p] of documented) assert.equal(isAllowedBackendCall(m, p), true, `${m} ${p}`)
for (const [m, p] of [['GET', '/auth/login'], ['DELETE', '/task/save'], ['DELETE', '/task/position'], ['DELETE', '/task/control'], ['GET', '/task/save'], ['POST', '/task'], ['GET', '/'], ['GET', '/admin'], ['GET', '/task/../auth/login'], ['GET', '//evil.example/x'], ['GET', '/globalConfig?x=1'], ['DELETE', '/task/a/b'], ['POST', '/task//schedule'], ['GET', 'satellite/all'], ['PATCH', '/task/save']] as const) assert.equal(isAllowedBackendCall(m, p), false, `${m} ${p} must be refused`)
assert.equal(isAllowedBackendCall('post', '/task/save'), true, 'method is case-insensitive')
assert.equal(buildBackendUrl('http://10.0.0.3:8050/', '/task/list'), 'http://10.0.0.3:8050/task/list')
assert.equal(buildBackendUrl('http://10.0.0.3:8050', '/task/list'), 'http://10.0.0.3:8050/task/list')

// ---- The stand-in backend follows the contract the adapters expect ----
import { handleFakeBackend, resetFakeBackend } from '../server/utils/fakeBackend.ts'
import { satelliteFromBackend as sat2, strategyFromBackend as cfg2 } from '../app/utils/backend/mapping.ts'
resetFakeBackend()
const fake = (m: string, p: string, token?: string, body?: unknown, query?: Record<string, unknown>) => handleFakeBackend(m, p, token, body, query)
assert.deepEqual([fake('GET', '/satellite/all').status, fake('GET', '/satellite/all').json], [401, null], 'no token: an empty 401')
assert.equal(fake('GET', '/globalConfig', 'made-up').status, 401, 'an unknown token: 401')
let r = fake('POST', '/auth/login', undefined, { userName: 'nobody', password: 'x', sso: false })
assert.deepEqual([r.status, r.json], [200, { data: null, code: 400, msg: '账号不存在' }], 'a refused login is HTTP 200 with code 400')
r = fake('POST', '/auth/login', undefined, { userName: 'demo', password: 'wrong', sso: false })
assert.equal((r.json as { code: number }).code, 400)
r = fake('POST', '/auth/login', undefined, {})
assert.equal((r.json as { code: number }).code, 400)
r = fake('POST', '/auth/login', undefined, { userName: 'demo', password: 'demo', sso: false })
const issued = unwrap<string>(r.json)
assert.match(issued, /^[0-9a-f]{32}$/)
const me = unwrap<Record<string, unknown>>(fake('GET', '/auth/currentUser', issued).json)
assert.deepEqual([me.userName, me.commander], ['demo', true])
assert.equal('password' in me, false, 'the password is never returned')
assert.equal('token' in me, false)
const sats = unwrap<Array<{ id: string }>>(fake('GET', '/satellite/all', issued).json).map(sat2)
assert.deepEqual(sats.map(s => [s.id, s.code, s.name]), [['sat-a', 'A', 'Satellite A'], ['sat-b', 'B', 'Satellite B'], ['sat-c', 'C', 'Satellite C']])
const got = unwrap<Record<string, unknown>>(fake('GET', '/globalConfig', issued).json)
assert.deepEqual(cfg2(got as never), S)
const saved = unwrap<Record<string, unknown>>(fake('POST', '/globalConfig', issued, { ...got, workEndTime: '17:30:00', taskBuffer: 2 }).json)
assert.deepEqual([saved.workEndTime, saved.taskBuffer, saved.id], ['17:30:00', 2, 1])
assert.deepEqual(unwrap<Record<string, unknown>>(fake('GET', '/globalConfig', issued).json).workEndTime, '17:30:00', 'the change is kept')
for (const bad2 of [{ nodeOverdue: 0 }, { nodeOverdue: 99 }, { taskBuffer: -1 }, { workStartTime: '09:15:00' }, { workEndTime: '08:00:00' }, { skipHolidays: 'yes' }]) {
  const refusal = fake('POST', '/globalConfig', issued, { ...got, ...bad2 })
  assert.deepEqual([refusal.status, (refusal.json as { code: number }).code], [200, 400], `refused: ${JSON.stringify(bad2)}`)
}
assert.equal(unwrap<Record<string, unknown>>(fake('GET', '/globalConfig', issued).json).workEndTime, '17:30:00', 'a refused change keeps the saved configuration')
assert.equal(fake('POST', '/globalConfig', 'nope', got).status, 401)
assert.equal(fake('GET', '/admin/users', issued).status, 404, 'unknown endpoints say so')

// tasks (stand-in)
type T = { id: string, satId: string, testItemId: string | null, name: string, startDate: string | null, duration: number }
const list = () => unwrap<Array<{ satId: string, satName: string, tasks: T[] }>>(fake('GET', '/task/list', issued).json)
const flat = () => list().flatMap(g => g.tasks)
const refusedWith = (res: { status: number, json: unknown }, text: RegExp) => { assert.deepEqual([res.status, (res.json as { code: number }).code], [200, 400]); assert.match((res.json as { msg: string }).msg, text) }
assert.equal(fake('GET', '/task/list').status, 401)
assert.deepEqual(list().map(g => [g.satId, g.tasks.length]), [['sat-a', 2], ['sat-b', 1], ['sat-c', 0]], 'every satellite is listed, with its tasks')
assert.equal(flat().some(t => 'predecessorTaskIds' in t), false, 'as documented, tasks come back without their prerequisites')
assert.deepEqual(unwrap<Array<{ satId: string }>>(fake('GET', '/task/list', issued, undefined, { satIds: ['sat-b'] }).json).map(g => g.satId), ['sat-b'])
assert.deepEqual(unwrap<Array<{ satId: string }>>(fake('GET', '/task/list', issued, undefined, { satIds: 'sat-a,sat-c' }).json).map(g => g.satId), ['sat-a', 'sat-c'], 'both array and comma forms are accepted')
// create: no id -> a new id comes back
const made = unwrap<T>(fake('POST', '/task/save', issued, { satId: 'sat-c', name: ' Battery test ', duration: 3, startDate: null, predecessorTaskIds: [] }).json)
assert.deepEqual([made.id, made.name, made.duration, made.startDate, made.satId], ['T0004', 'Battery test', 3, null, 'sat-c'])
assert.equal(flat().length, 4)
// update: id given -> same task changes
const upd = unwrap<T>(fake('POST', '/task/save', issued, { id: made.id, satId: 'sat-c', name: 'Battery test 2', duration: 4, startDate: '2026-12-01T00:00:00.000Z', predecessorTaskIds: [] }).json)
assert.deepEqual([upd.id, upd.name, upd.duration, upd.startDate], ['T0004', 'Battery test 2', 4, '2026-12-01'])
assert.equal(flat().length, 4, 'an update does not add a task')
// refusals
const base = { satId: 'sat-c', name: 'x', duration: 1, startDate: null, predecessorTaskIds: [] as string[] }
refusedWith(fake('POST', '/task/save', issued, { ...base, name: '  ' }), /名称/)
refusedWith(fake('POST', '/task/save', issued, { ...base, duration: 0 }), /时长/)
refusedWith(fake('POST', '/task/save', issued, { ...base, duration: 1.5 }), /时长/)
refusedWith(fake('POST', '/task/save', issued, { ...base, satId: 'nope' }), /卫星不存在/)
refusedWith(fake('POST', '/task/save', issued, { ...base, startDate: '2026-02-30' }), /日期/)
refusedWith(fake('POST', '/task/save', issued, { ...base, id: 'T9999' }), /任务不存在/)
refusedWith(fake('POST', '/task/save', issued, { ...base, id: 'T0001', satId: 'sat-b' }), /更换/)
refusedWith(fake('POST', '/task/save', issued, { ...base, predecessorTaskIds: ['T0001'] }), /同一颗卫星/)
refusedWith(fake('POST', '/task/save', issued, { ...base, id: made.id, predecessorTaskIds: [made.id] }), /同一颗卫星/)
refusedWith(fake('POST', '/task/save', issued, 'oops'), /参数/)
assert.equal(flat().length, 4, 'refused saves change nothing')
// prerequisites are checked, and loops are refused (T0002 already depends on T0001)
const t1 = flat().find(t => t.id === 'T0001')!
refusedWith(fake('POST', '/task/save', issued, { ...t1, predecessorTaskIds: ['T0002'] }), /闭环/)
unwrap(fake('POST', '/task/save', issued, { id: 'T0002', satId: 'sat-a', name: 'Vibration test', duration: 1, startDate: null, predecessorTaskIds: [] }).json)
// schedule / unschedule
assert.equal(unwrap<T>(fake('POST', '/task/T0002/schedule', issued, { startDate: '2026-11-18' }).json).startDate, '2026-11-18')
assert.equal(unwrap<T>(fake('POST', '/task/T0002/schedule', issued, { startDate: '2026-11-19T00:00:00.000Z' }).json).startDate, '2026-11-19', 'a datetime is accepted')
refusedWith(fake('POST', '/task/T0002/schedule', issued, { startDate: 'soon' }), /日期/)
refusedWith(fake('POST', '/task/T0002/schedule', issued, {}), /日期/)
refusedWith(fake('POST', '/task/T9999/schedule', issued, { startDate: '2026-11-18' }), /任务不存在/)
assert.equal(unwrap<T>(fake('POST', '/task/T0002/unschedule', issued).json).startDate, null)
refusedWith(fake('POST', '/task/T9999/unschedule', issued), /任务不存在/)
assert.equal(fake('POST', '/task/T0002/schedule', 'bad', { startDate: '2026-11-18' }).status, 401)
// delete: refused while another task depends on it
unwrap(fake('POST', '/task/save', issued, { id: 'T0002', satId: 'sat-a', name: 'Vibration test', duration: 1, startDate: null, predecessorTaskIds: ['T0001'] }).json)
refusedWith(fake('DELETE', '/task/T0001', issued), /依赖/)
unwrap(fake('DELETE', '/task/T0002', issued).json)
unwrap(fake('DELETE', '/task/T0001', issued).json)
assert.deepEqual(flat().map(t => t.id).sort(), ['T0003', 'T0004'])
refusedWith(fake('DELETE', '/task/T0001', issued), /任务不存在/)
assert.equal(fake('DELETE', '/task/T0003', 'bad').status, 401)
assert.equal(fake('DELETE', '/task/save', issued).status, 404, 'DELETE /task/save is not a task id')
unwrap(fake('POST', '/auth/logout', issued).json)
assert.equal(fake('GET', '/auth/currentUser', issued).status, 401, 'a signed-out token stops working')
resetFakeBackend()
assert.equal(fake('GET', '/auth/currentUser', issued).status, 401, 'reset forgets all sessions')
const issued2 = unwrap<string>(fake('POST', '/auth/login', undefined, { userName: 'demo', password: 'demo' }).json)
// positions (stand-in)
const pos = (taskId: string, moduleType: string) => fake('GET', '/task/position', issued2, undefined, { taskId, moduleType })
assert.equal(unwrap(pos('T0001', 'TaskManage').json), null, 'no saved position reads back as null')
assert.equal(fake('GET', '/task/position', undefined, undefined, { taskId: 'T0001', moduleType: 'TaskManage' }).status, 401)
unwrap(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'TaskManage', x: 20770.5, y: 120 }).json)
unwrap(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'TaskMonitor', x: 0, y: 60 }).json)
assert.deepEqual(unwrap(pos('T0001', 'TaskManage').json), { taskId: 'T0001', moduleType: 'TaskManage', x: 20770.5, y: 120 })
assert.deepEqual(unwrap<{ y: number }>(pos('T0001', 'TaskMonitor').json).y, 60, 'each module has its own position')
unwrap(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'TaskManage', x: 20771.5, y: 10 }).json)
assert.equal(unwrap<{ x: number }>(pos('T0001', 'TaskManage').json).x, 20771.5, 'saving again replaces it')
assert.equal(boardPositionFromBackend(unwrap(pos('T0001', 'TaskManage').json)!)?.dayFrac, 20771.5)
unwrap(fake('POST', '/task/position/save', issued2, boardPositionToBackend('T0001', null)).json)
assert.equal(boardPositionFromBackend(unwrap(pos('T0001', 'TaskManage').json)), null, 'a cleared position reads as none')
refusedWith(fake('POST', '/task/position/save', issued2, { taskId: 'T9999', moduleType: 'TaskManage', x: 1, y: 1 }), /任务不存在/)
refusedWith(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'Other', x: 1, y: 1 }), /模块/)
refusedWith(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'TaskManage', x: 'a', y: 1 }), /坐标/)
refusedWith(fake('POST', '/task/position/save', issued2, { taskId: 'T0001', moduleType: 'TaskManage', x: 1, y: Number.NaN }), /坐标/)
refusedWith(pos('T9999', 'TaskManage'), /任务不存在/)
refusedWith(pos('T0001', 'Nope'), /模块/)
assert.equal(fake('POST', '/task/position/save', 'bad', { taskId: 'T0001', moduleType: 'TaskManage', x: 1, y: 1 }).status, 401)
unwrap(fake('POST', '/task/position/save', issued2, { taskId: 'T0003', moduleType: 'TaskManage', x: 5, y: 5 }).json)
unwrap(fake('DELETE', '/task/T0003', issued2).json)
refusedWith(pos('T0003', 'TaskManage'), /任务不存在/)
assert.equal(unwrap<Array<{ tasks: unknown[] }>>(fake('GET', '/task/list', issued2).json).flatMap(g => g.tasks).length, 2, 'T0003 was deleted above')
assert.equal(unwrap<T>(fake('POST', '/task/save', issued2, { satId: 'sat-a', name: 'n', duration: 1 }).json).id, 'T0004', 'and the id counter')
resetFakeBackend()

// ---- Test specification tree ----
{
  resetFakeBackend()
  const login = unwrap<string>(fake('POST', '/auth/login', undefined, { userName: 'demo', password: 'demo', sso: false }).json)
  const full = specTreeFromBackend(unwrap(fake('GET', '/testSpecification/tree', login, undefined, { satId: 'sat-a' }).json))
  assert.deepEqual(full.map(n => [n.name, n.leaf, n.children.length]), [['Environmental tests', false, 2], ['Functional tests', false, 1]], 'sat-a sees its own leaves only')
  assert.equal(findSpecNode(full, 'item-tvac')?.important, true)
  assert.equal(findSpecNode(full, 'item-ant'), null, 'a leaf of another satellite is not offered')
  const found = specTreeFromBackend(unwrap(fake('GET', '/testSpecification/tree', login, undefined, { satId: 'sat-a', keyword: 'VIB' }).json))
  assert.deepEqual(found.map(n => n.children.map(c => c.id)), [['item-vib']], 'the keyword is case-insensitive and keeps the parent')
  assert.deepEqual(specTreeFromBackend(null), [], 'null is an empty tree')
  assert.throws(() => specTreeFromBackend({}), BackendError)
  const odd = specTreeFromBackend([{ id: 5, name: ' A ' }, { name: 'no id' }, { id: 'x', name: '' }, { key: 'k', name: 'Group', isLeaf: false, children: [{ id: 'l', name: 'Leaf' }] }])
  assert.deepEqual(odd.map(n => [n.id, n.name, n.leaf]), [['5', 'A', true], ['k', 'Group', false]], 'numeric ids become text; unusable nodes are dropped')
  assert.equal(odd[1]!.children[0]!.leaf, true)
  // The shape the real tree has (seen by the probe): ids and keys are UUIDs, a leaf has `children: []`, and `mainVersion` is a boolean
  const real = specTreeFromBackend([
    { id: '931db2eb-a38b-4ba9-ba7b-898d357cc22c', key: '931db2eb-a38b-4ba9-ba7b-898d357cc22c', name: '测试', isLeaf: false, mainVersion: false, testStage: null, satId: null, important: false, children: [
      { id: '5a01fbb4-1da2-4d2a-a9c1-dba50f9317b8', key: '5a01fbb4-1da2-4d2a-a9c1-dba50f9317b8', name: '卫星常用程序', children: [], isLeaf: true, mainVersion: false, testStage: null, satId: null, important: false }
    ] },
    { id: 'f403db33-e097-46a2-a4d6-cf2194bae928', key: 'f403db33-e097-46a2-a4d6-cf2194bae928', name: '测试细则', isLeaf: false, mainVersion: false, testStage: null, satId: null, important: false, children: [] }
  ])
  assert.deepEqual(real.map(n => [n.name, n.leaf, n.children.length]), [['测试', false, 1], ['测试细则', false, 0]])
  assert.deepEqual([real[0]!.children[0]!.name, real[0]!.children[0]!.leaf, real[0]!.children[0]!.id], ['卫星常用程序', true, '5a01fbb4-1da2-4d2a-a9c1-dba50f9317b8'], 'a leaf is picked by its UUID')
  assert.deepEqual([real[0]!.children[0]!.version, real[0]!.children[0]!.stage, real[0]!.children[0]!.important], [null, null, false], 'a boolean mainVersion and a null stage show as nothing')
  assert.equal(findSpecNode(real, '5a01fbb4-1da2-4d2a-a9c1-dba50f9317b8')?.name, '卫星常用程序')
  const made = unwrap<T>(fake('POST', '/task/save', login, { satId: 'sat-a', name: 'From spec', duration: 1, testItemId: 'item-tvac' }).json)
  assert.equal(made.testItemId, 'item-tvac')
  assert.equal((fake('POST', '/task/save', login, { satId: 'sat-a', name: 'Bad', duration: 1, testItemId: 'nope' }).json as { code: number }).code, 400, 'an unknown test item is refused')
  resetFakeBackend()
}

// ---- The run state and the prerequisites the real backend sends (seen by the probe, not documented) ----
{
  const states: Array<[unknown, string | null]> = [['Running', 'running'], ['RUNNING', 'running'], ['in_progress', 'running'], ['Paused', 'interrupted'], ['interrupted', 'interrupted'], ['Success', 'succeeded'], ['COMPLETED', 'succeeded'], ['Failed', 'failed'], ['canceled', 'cancelled'], ['Stopped', 'ended'], ['Dispatched', 'dispatched'], ['Interrupted', 'interrupted'], ['Pending', null], ['PendingDispatch', null], ['PendingArrangement', null], ['', null], [null, null], [3, null], ['something else', null]]
  for (const [input, out] of states) assert.equal(executionStatusFromBackend(input), out, `state ${JSON.stringify(input)}`)
  assert.deepEqual(['Pending', 'WAITING', 'not_started', 'PendingDispatch', 'pending_allocation', 'PendingArrangement', 'Running', 'Dispatched', null, 7].map(isWaitingState), [true, true, true, true, true, true, false, false, false, false])
  assert.equal(predecessorIdsFromBackend(undefined), null, 'not sent at all')
  assert.equal(predecessorIdsFromBackend('T1'), null, 'not a list')
  assert.deepEqual(predecessorIdsFromBackend([]), [], 'an empty list is an answer')
  assert.deepEqual(predecessorIdsFromBackend(['T1', 2, ' T3 ', '', 'T1']), ['T1', '2', 'T3'], 'ids: text or number, trimmed, no duplicates')
  assert.deepEqual(predecessorIdsFromBackend([{ id: 'T1', name: 'x' }, { taskId: 'T2' }, {}, null, 5]), ['T1', 'T2', '5'], 'task objects: id or taskId')

  const dto2 = (extra: object): BackendTask => ({ id: 'T-9', satId: 's1', name: 'Run', duration: 2, startDate: '2026-11-16', ...extra })
  const fresh = taskFromBackend(dto2({ state: 'Running', predecessorTasks: [{ id: 'T-1' }] }), S, null, NOW)
  assert.deepEqual([fresh.status, fresh.predecessors, fresh.relationsConfigured], ['running', ['T-1'], true], 'a new task takes the backend state and prerequisites')
  assert.deepEqual([taskFromBackend(dto2({ state: 'Pending' }), S, null, NOW).status, taskFromBackend(dto2({}), S, null, NOW).status], ['pending_arrangement', 'pending_arrangement'], 'waiting or unknown states change nothing')
  const known = { ...taskFromBackend(dto2({}), S, null, NOW), predecessors: ['T-7'], relationsConfigured: true, arranged: true, status: 'pending_dispatch' as const }
  assert.deepEqual(taskFromBackend(dto2({}), S, known, NOW).predecessors, ['T-7'], 'no prerequisites sent: what the app knows is kept')
  assert.deepEqual(taskFromBackend(dto2({ predecessorTasks: [] }), S, known, NOW).predecessors, ['T-7'], 'an empty list does not clear them: the backend always answers [] (it does not return what it was sent)')
  assert.deepEqual(taskFromBackend(dto2({ predecessorTasks: [{ id: 'T-2' }] }), S, known, NOW).predecessors, ['T-2'], 'prerequisites the backend does send win')
  assert.deepEqual(taskFromBackend(dto2({ predecessorTasks: ['T-2'] }), S, { ...known, relationsConfigured: false }, NOW).relationsConfigured, true, 'sent prerequisites count as saved')
  assert.equal(taskFromBackend(dto2({ state: 'Succeeded' }), S, known, NOW).status, 'succeeded', 'the backend says it ran: it shows that')
  // The real backend's own example: a task with a date whose state is PendingDispatch
  assert.equal(taskFromBackend(dto2({ state: 'PendingDispatch' }), S, null, NOW).status, 'pending_arrangement', 'a pending state leaves a new task as it is')
  assert.equal(taskFromBackend(dto2({ state: 'PendingDispatch' }), S, known, NOW).status, 'pending_dispatch', 'and an arranged one keeps its local status')
  assert.equal(taskFromBackend(dto2({ state: 'Dispatched' }), S, null, NOW).status, 'dispatched')
  assert.equal(taskFromBackend(dto2({ state: 'PendingDispatch' }), S, { ...known, status: 'dispatched' }, NOW).status, 'pending_dispatch', 'a local "dispatched" the backend does not know of is undone')
  assert.equal(taskFromBackend(dto2({ state: 'Pending' }), S, { ...known, status: 'running' }, NOW).status, 'pending_dispatch', 'the backend says it has not started: a local "running" is undone')
  assert.equal(taskFromBackend(dto2({ state: 'Pending' }), S, { ...known, arranged: false, status: 'running' }, NOW).status, 'pending_arrangement')
  assert.equal(taskFromBackend(dto2({ state: 'Pending' }), S, known, NOW).status, 'pending_dispatch', 'a waiting task keeps its local waiting status')
  assert.equal(taskFromBackend(dto2({ state: 'who knows' }), S, { ...known, status: 'running' }, NOW).status, 'running', 'an unknown state is ignored, not guessed at')

  resetFakeBackend()
  const login = unwrap<string>(fake('POST', '/auth/login', undefined, { userName: 'demo', password: 'demo', sso: false }).json)
  type TV = { id: string, state: string, predecessorTasks: Array<{ id: string }> }
  const list = () => unwrap<Array<{ tasks: TV[] }>>(fake('GET', '/task/list', login).json).flatMap(g => g.tasks)
  assert.deepEqual(list().map(t => [t.id, t.state, t.predecessorTasks.map(p => p.id)]), [['T0001', 'PendingDispatch', []], ['T0002', 'PendingArrangement', ['T0001']], ['T0003', 'PendingDispatch', []]], 'the stand-in sends both fields')
  fake('PUT', '/task/control', login, { taskId: 'T0001', satId: 'sat-a', controlType: 'Start' })
  fake('PUT', '/task/control', login, { taskId: 'T0003', satId: 'sat-b', controlType: 'Start' })
  fake('PUT', '/task/control', login, { taskId: 'T0003', satId: 'sat-b', controlType: 'Pause' })
  assert.deepEqual(list().map(t => t.state), ['Running', 'PendingArrangement', 'Interrupted'], 'its state follows the control calls')
  assert.deepEqual(list().map(t => executionStatusFromBackend(t.state)), ['running', null, 'interrupted'], 'and the app understands them')
  const pending = fake('GET', '/testSpecification/tree', login, undefined, { satId: 'sat-a', keyword: '__pending' })
  assert.deepEqual([pending.status, pending.json], [202, null], 'the tree can answer 202 with no body, like the real one did')
  resetFakeBackend()
}

// ---- A success without a body (direct mode gets the raw empty answer, the proxy sends the same marker) ----
assert.deepEqual(emptySuccess(202, ''), { accepted: true, status: 202 })
assert.deepEqual(emptySuccess(200, null), { accepted: true, status: 200 })
assert.deepEqual(emptySuccess(204, undefined), { accepted: true, status: 204 })
assert.equal(emptySuccess(401, ''), '', 'an empty 401 is not a success')
assert.equal(emptySuccess(502, null), null, 'nor is an empty 502')
const envelope = { data: null, code: 400, msg: '卫星ID不能为空' }
assert.equal(emptySuccess(202, envelope), envelope, 'a real answer (even an error envelope) is left alone')
assert.deepEqual(emptySuccess(200, []), [], 'an empty list is an answer')

// ---- Saying why the backend could not be reached (a wrong address was the real cause once: this Mac's own address) ----
const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.3:8050'), { code: 'ECONNREFUSED' })
assert.equal(describeUpstreamFailure(refused, '10.0.0.3:8050', true), 'The backend refused the connection (nothing is listening at 10.0.0.3:8050)', 'development names the address')
assert.equal(describeUpstreamFailure(refused, '10.0.0.3:8050', false), 'The backend refused the connection', 'production never shows the address')
assert.equal(describeUpstreamFailure(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'nope.local:8050', true), 'The backend address could not be found (nope.local:8050)')
assert.equal(describeUpstreamFailure(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }), 'a:1', true), 'The backend host cannot be reached from this machine')
assert.equal(describeUpstreamFailure(new Error('socket hang up'), 'a:1', true), 'The backend closed the connection without answering')
assert.equal(describeUpstreamFailure(Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'a:1', true), 'The backend closed the connection without answering')
assert.equal(describeUpstreamFailure(new Error('The request timed out'), 'a:1', true), 'The backend did not answer in time')
assert.equal(describeUpstreamFailure('weird', 'a:1', true), 'The backend could not be reached')
assert.equal(describeUpstreamFailure(null, 'a:1', false), 'The backend could not be reached')

console.log('All backend adapter checks passed')
