// Run: node scripts/check.ts   (Node >= 22.18 strips types natively)
import assert from 'node:assert/strict'
import { createTask, nextTaskId, PlanningError } from '../app/utils/planning/tasks.ts'
import { applySatelliteCatalog, parseSatelliteCatalog } from '../app/utils/planning/satellites.ts'
import { initialState } from '../app/utils/planning/initial.ts'
import { hoursToSlots, slotsToHours, DEFAULT_STRATEGY } from '../app/utils/planning/strategy.ts'

const throws = (fn: () => unknown, text: RegExp) => assert.throws(fn, (e: unknown) => e instanceof PlanningError && text.test(e.message))

// A task's duration is in hours: 90 planned hours = 180 half-hour slots, whatever the working hours are.
assert.equal(hoursToSlots(90), 180); assert.equal(slotsToHours(hoursToSlots(90)), 90); assert.equal(hoursToSlots(0), 0)
void DEFAULT_STRATEGY

// Task creation
let state = initialState()
const a = createTask(state, { satelliteId: 'sat-a', name: '  Thermal test ', plannedHours: '27' })
assert.equal(a.task.id, 'A-1')
assert.equal(a.task.name, 'Thermal test')
assert.equal(a.task.status, 'pending_arrangement')
assert.deepEqual([a.task.predecessors, a.task.relationsConfigured, a.task.equipment, a.task.startSlot], [[], false, null, null])
assert.equal(a.task.durationSlots, 54)
assert.equal(a.task.baseSlots, 54)
assert.deepEqual(a.task.segments, [])
state = a.state
assert.equal(createTask(state, { satelliteId: 'sat-a', name: 'x', plannedHours: 9 }).task.id, 'A-2')
assert.equal(createTask(state, { satelliteId: 'sat-b', name: 'x', plannedHours: 9 }).task.id, 'B-1')
assert.equal(nextTaskId({ ...state, tasks: [{ ...a.task, id: 'A-9' }] }, state.satellites[0]!), 'A-10')
throws(() => createTask(state, { satelliteId: 'nope', name: 'x', plannedHours: 9 }), /valid satellite/)
throws(() => createTask(state, { satelliteId: 'sat-a', name: ' ', plannedHours: 9 }), /task name/)
throws(() => createTask(state, { satelliteId: 'sat-a', name: 'x'.repeat(101), plannedHours: 9 }), /at most 100/)
for (const bad of [0, -1, 1.5, '', 'abc']) throws(() => createTask(state, { satelliteId: 'sat-a', name: 'x', plannedHours: bad }), /whole number/)
assert.equal(state.tasks.length, 1, 'createTask must not mutate its input')

// Catalog
throws(() => parseSatelliteCatalog({}), /no satellites/)
throws(() => parseSatelliteCatalog([]), /no satellites/)
throws(() => parseSatelliteCatalog([{ id: '1', code: 'A', name: '' }]), /missing/)
throws(() => parseSatelliteCatalog([{ id: '1', code: 'A', name: 'x' }, { id: '2', code: 'A', name: 'y' }]), /duplicate/)
assert.equal(parseSatelliteCatalog({ data: [{ id: '1', code: 'A', name: 'x' }] }).length, 1)
assert.equal(parseSatelliteCatalog({ satellites: [{ id: '1', code: 'A', name: 'x' }] }).length, 1)
const refreshed = applySatelliteCatalog(state, [{ id: 'sat-b', code: 'B', name: 'Renamed B' }])
assert.deepEqual(refreshed.satellites.map(s => s.id), ['sat-b', 'sat-a'], 'sat-a is kept because a task references it; unreferenced sat-c is dropped')


// ---- Scheduling ----
import { completeArrangement, hasCycle, laneDate, moveTask, setRequestedDate, updateRelations } from '../app/utils/planning/arrange.ts'
import { DEMO_CALENDAR, type Calendar } from '../app/utils/planning/calendar.ts'
import { allocate, buildBookings, taskSegments } from '../app/utils/planning/schedule.ts'
import { dayOfSlot, dayIndex, dateOf, formatSlot, monthRange, weekRange, addMonths, todayDate, isValidDate, SLOTS_PER_DAY } from '../app/utils/planning/time.ts'
import type { PlanningState } from '../app/types/planning.ts'

const S = DEFAULT_STRATEGY
const cal: Calendar = { holidays: new Set(), equipment: ['Device A', 'Device B', 'Device C'], catalog: DEMO_CALENDAR.catalog, maintenance: [] }
const TODAY = '2026-11-12' // a Thursday
const mk = (names: Array<[string, number]>, sat = 'sat-a'): PlanningState => names.reduce((st, [name, days]) => createTask(st, { satelliteId: sat, name, plannedHours: days * 9 }).state, initialState())
const configure = (st: PlanningState, id: string, preds: string[]) => updateRelations(st, id, preds)
const get = (st: PlanningState, id: string) => st.tasks.find(t => t.id === id)!

// time helpers
assert.equal(todayDate(new Date('2026-11-12T20:30:00Z')), '2026-11-13', 'Asia/Singapore is UTC+8')
assert.equal(dateOf(dayIndex('2026-11-12')), '2026-11-12')
assert.ok(isValidDate('2026-02-28') && !isValidDate('2026-02-30') && !isValidDate('x'))
assert.deepEqual(monthRange('2026-11-12'), { start: '2026-11-01', end: '2026-11-30' })
assert.deepEqual(weekRange('2026-11-12', 2), { start: '2026-11-09', end: '2026-11-22' })
assert.equal(addMonths('2026-12-15', 1), '2027-01-01')
assert.equal(formatSlot(dayIndex('2026-11-12') * SLOTS_PER_DAY + 19), '2026-11-12 09:30')

// Single day: Thursday 09:00-18:00
let st = configure(mk([['T1', 1]]), 'A-1', [])
let r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.deepEqual([r.scheduled, r.failed], [['A-1'], []])
assert.equal(formatSlot(get(r.state, 'A-1').startSlot), '2026-11-12 09:00')
assert.equal(formatSlot(get(r.state, 'A-1').endSlot), '2026-11-12 18:00')
assert.equal(get(r.state, 'A-1').status, 'pending_dispatch')
assert.equal(laneDate(get(r.state, 'A-1')), '2026-11-12')

// Multi-day: 3 days from Thursday spans Thu, Fri, Mon (weekend skipped); gaps stay free
st = configure(mk([['T1', 3]]), 'A-1', [])
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(formatSlot(get(r.state, 'A-1').endSlot), '2026-11-16 18:00')
const segs = taskSegments(get(r.state, 'A-1'))
assert.equal(segs.length, 3)
assert.deepEqual(segs.map(s => dateOf(Math.floor(s.start / 48))), ['2026-11-12', '2026-11-13', '2026-11-16'])

// Ten planned days = 90 hours = 10 working days of 9 h
st = configure(mk([['T1', 10]]), 'A-1', [])
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(taskSegments(get(r.state, 'A-1')).length, 10)
assert.equal(formatSlot(get(r.state, 'A-1').endSlot), '2026-11-25 18:00')

// Requested date is the earliest start; past dates are clamped to today
st = configure(mk([['T1', 1], ['T2', 1]]), 'A-1', [])
st = configure(st, 'A-2', [])
st = setRequestedDate(setRequestedDate(st, 'A-1', '2026-11-20'), 'A-2', '2026-01-01')
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(formatSlot(get(r.state, 'A-1').startSlot), '2026-11-20 09:00')
assert.equal(formatSlot(get(r.state, 'A-2').startSlot), '2026-11-12 09:00')
assert.equal(get(r.state, 'A-1').equipment, get(r.state, 'A-2').equipment, 'no conflict, both fit the first device')

// Equipment conflict: three same-day tasks use three devices; a fourth moves to the next working day
st = mk([['a', 1], ['b', 1], ['c', 1], ['d', 1]])
for (const id of ['A-1', 'A-2', 'A-3', 'A-4']) st = configure(st, id, [])
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.deepEqual(new Set(['A-1', 'A-2', 'A-3'].map(id => get(r.state, id).equipment)), new Set(cal.equipment))
assert.equal(formatSlot(get(r.state, 'A-4').startSlot), '2026-11-13 09:00')

// Prerequisite: starts after predecessor end + 1 day buffer
st = configure(configure(mk([['p', 1], ['q', 1]]), 'A-1', []), 'A-2', ['A-1'])
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(formatSlot(get(r.state, 'A-2').startSlot), '2026-11-16 09:00', 'Thu end 18:00 + 1 day = Fri 18:00 -> next working slot is Mon 09:00')

// Maintenance is avoided: with only Device B in the pool, a task cannot run inside its maintenance days
const bOnly: Calendar = { ...DEMO_CALENDAR, equipment: ['Device B'], holidays: new Set() }
st = configure(mk([['m', 1]]), 'A-1', [])
st = setRequestedDate(st, 'A-1', '2026-11-18')
r = completeArrangement(st, 'sat-a', TODAY, bOnly)
assert.equal(formatSlot(get(r.state, 'A-1').startSlot), '2026-11-23 09:00', 'maintenance 18-20 Nov, then the weekend')

// Failure: unarranged predecessor -> reason, independent task still scheduled
st = mk([['p', 1], ['q', 1], ['free', 1]])
st = configure(configure(configure(st, 'A-1', []), 'A-2', ['A-1']), 'A-3', [])
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.deepEqual(r.failed, [], 'A-1 is in the same batch, so A-2 succeeds')
st = mk([['p', 1], ['q', 1], ['free', 1]])
st = configure(configure(st, 'A-2', ['A-1']), 'A-3', [])
st = { ...st, tasks: st.tasks.map(t => t.id === 'A-1' ? { ...t, arranged: true, status: 'pending_allocation' as const } : t) }   // A-1 failed earlier: it has no time or device
r = completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(get(r.state, 'A-2').status, 'pending_allocation')
assert.match(get(r.state, 'A-2').planningIssue ?? '', /A-1 has no time and device/)
assert.equal(get(r.state, 'A-2').arranged, true)
assert.equal(get(r.state, 'A-3').status, 'pending_dispatch')
assert.equal(get(r.state, 'A-1').status, 'pending_allocation', 'the earlier failure is left as it was')
// Prerequisites are optional: a task whose prerequisites were never saved is arranged like any other
const optional = completeArrangement(mk([['x', 1], ['y', 1]]), 'sat-a', TODAY, cal)
assert.deepEqual([optional.scheduled, optional.failed], [['A-1', 'A-2'], []], 'no saved prerequisites: both are independent and get scheduled')
assert.deepEqual(optional.state.tasks.map(t => [t.relationsConfigured, t.arranged, t.status]), [[false, true, 'pending_dispatch'], [false, true, 'pending_dispatch']], 'and nothing is recorded as configured')
throws(() => completeArrangement(initialState(), 'sat-a', TODAY, cal), /no tasks waiting/)

// Relations: cycles, same satellite, self, empty list is explicit
st = mk([['p', 1], ['q', 1]])
st = createTask(st, { satelliteId: 'sat-b', name: 'other', plannedHours: 9 }).state
assert.equal(get(configure(st, 'A-1', []), 'A-1').relationsConfigured, true)
assert.equal(get(st, 'A-1').relationsConfigured, false)
st = configure(st, 'A-2', ['A-1'])
throws(() => configure(st, 'A-1', ['A-2']), /cycle/)
throws(() => configure(st, 'A-1', ['A-1']), /same satellite/)
throws(() => configure(st, 'A-1', ['B-1']), /same satellite/)
assert.ok(hasCycle([{ id: 'x', predecessors: ['y'] }, { id: 'y', predecessors: ['x'] }]))

// Requested date rules
throws(() => setRequestedDate(st, 'A-1', '2026-02-30'), /Invalid date/)
assert.equal(get(setRequestedDate(setRequestedDate(st, 'A-1', '2026-11-20'), 'A-1', null), 'A-1').requestedDate, null)
throws(() => setRequestedDate(r.state, 'A-3', '2026-11-20'), /Arranged tasks/)

// moveTask: reschedules, avoids conflicts, respects dependents, is atomic on failure
st = configure(configure(mk([['p', 1], ['q', 1]]), 'A-1', []), 'A-2', ['A-1'])
r = completeArrangement(st, 'sat-a', TODAY, cal)
const moved = moveTask(r.state, 'A-1', '2026-11-13', TODAY, cal)
assert.equal(formatSlot(get(moved, 'A-1').startSlot), '2026-11-13 09:00')
throws(() => moveTask(r.state, 'A-1', '2026-11-30', TODAY, cal), /finish after A-2 starts/)
assert.equal(formatSlot(get(r.state, 'A-1').startSlot), '2026-11-12 09:00', 'failed move leaves state untouched')
const earlier = moveTask(r.state, 'A-2', '2026-11-12', TODAY, cal)
assert.equal(formatSlot(get(earlier, 'A-2').startSlot), '2026-11-16 09:00', 'cannot start before predecessor end + buffer')
assert.doesNotThrow(() => moveTask({ ...r.state, tasks: r.state.tasks.map(t => ({ ...t, status: 'running' as const })) }, 'A-1', '2026-11-13', TODAY, cal), 'the front end does not lock a running task')
// Retrying a pending_allocation task after its prerequisite is arranged
let retry = configure(mk([['p', 1], ['q', 1]]), 'A-2', ['A-1'])
retry = { ...retry, tasks: retry.tasks.map(t => t.id === 'A-1' ? { ...t, arranged: true, status: 'pending_allocation' as const } : t) }   // A-1 could not be allocated earlier
retry = completeArrangement(retry, 'sat-a', TODAY, cal).state
assert.equal(get(retry, 'A-2').status, 'pending_allocation')
retry = moveTask(retry, 'A-1', '2026-11-12', TODAY, cal)
assert.equal(get(retry, 'A-1').status, 'pending_dispatch')
retry = moveTask(retry, 'A-2', '2026-11-12', TODAY, cal)
assert.equal(get(retry, 'A-2').status, 'pending_dispatch')

// Inputs are never mutated
const before = JSON.stringify(st)
completeArrangement(st, 'sat-a', TODAY, cal)
assert.equal(JSON.stringify(st), before)

// allocate respects bookings directly
const bk = buildBookings(r.state.tasks)
const alloc = allocate(18, dayIndex(TODAY) * 48, bk, S, cal)!
assert.notEqual(alloc.equipment, get(r.state, 'A-1').equipment)


// ---- Workbench ----
import { buildSegments, normalizeSegments, overtimeSlotCount, resizeSegments, segmentLength } from '../app/utils/planning/segments.ts'
import { placeTask, placeableTasks, randomPlacement, publishPlan, resizeTask, setOvertimeEnabled, setTaskSchedule, shiftTask, tasksWithOvertime } from '../app/utils/planning/workbench.ts'
import { blocking, validateTasks } from '../app/utils/planning/validate.ts'

const at = (date: string, hh: number, mm = 0) => dayIndex(date) * 48 + hh * 2 + mm / 30
const span = (seg: { start: number, end: number }) => `${formatSlot(seg.start)}-${formatSlot(seg.end).slice(11)}`
const arranged = (days: number) => completeArrangement(configure(mk([['w', days]]), 'A-1', []), 'sat-a', TODAY, cal).state

// buildSegments: continuous first day, working pattern afterwards
assert.deepEqual(buildSegments(at('2026-11-12', 9), 18, S, cal).map(span), ['2026-11-12 09:00-18:00'])
assert.deepEqual(buildSegments(at('2026-11-13', 14), 18, S, cal).map(span), ['2026-11-13 14:00-18:00', '2026-11-16 09:00-14:00'], 'Friday 14:00 start: 4 h that day, the remaining 5 h on Monday')
assert.deepEqual(buildSegments(at('2026-11-14', 10), 4, S, cal).map(span), ['2026-11-14 10:00-12:00'], 'non-working day: one overtime segment')
assert.equal(overtimeSlotCount(buildSegments(at('2026-11-14', 10), 4, S, cal), S, cal), 4)
assert.deepEqual(buildSegments(at('2026-11-12', 7), 8, S, cal).map(span), ['2026-11-12 07:00-11:00'], 'starts before work hours and continues into them')
throws(() => buildSegments(1.5, 4, S, cal), /30-minute/)
throws(() => buildSegments(0, 0, S, cal), /positive/)

// normalize: split at midnight, reject overlap and two segments on one day
assert.equal(normalizeSegments([{ start: at('2026-11-12', 23), end: at('2026-11-13', 1) }]).length, 2)
throws(() => normalizeSegments([{ start: 10, end: 20 }, { start: 15, end: 30 }]), /overlap/)
throws(() => normalizeSegments([{ start: 10, end: 12 }, { start: 14, end: 16 }]), /one continuous segment per day/)
assert.equal(normalizeSegments([{ start: 10, end: 12 }, { start: 12, end: 14 }]).length, 1, 'touching pieces merge')

// shiftTask: fine move creates overtime and switches the global flag on; day move keeps working shape
let wb = arranged(1)
let shifted = shiftTask(wb, 'A-1', 2, undefined, cal)                       // +1 h
assert.equal(span(get(shifted, 'A-1').segments[0]!), '2026-11-12 10:00-19:00')
assert.equal(shifted.overtimeEnabled, true)
assert.equal(wb.overtimeEnabled, false, 'input state untouched')
shifted = shiftTask(wb, 'A-1', 48, 'Device E', cal)                         // +1 day, other device
assert.equal(get(shifted, 'A-1').equipment, 'Device E')
assert.equal(shifted.overtimeEnabled, false)
assert.equal(get(shifted, 'A-1').status, 'pending_dispatch')
throws(() => shiftTask(wb, 'A-1', 0, 'Nope', cal), /catalog/)
// multi-day shift that would put two segments on one day is rejected
wb = arranged(2)                                                          // Thu + Fri
throws(() => shiftTask(wb, 'A-1', 24, undefined, cal), /one continuous segment per day|overlap/)

// resizeTask: effort conservation
wb = arranged(2)                                                          // Thu 09-18, Fri 09-18  (36 slots)
let rs = resizeTask(wb, 'A-1', 0, 'end', -4, cal)                         // shorten Thursday by 2 h
assert.deepEqual(get(rs, 'A-1').segments.map(span), ['2026-11-12 09:00-16:00', '2026-11-13 09:00-18:00', '2026-11-16 09:00-11:00'], 'freed hours reappear on the next working day')
assert.equal(get(rs, 'A-1').durationSlots, 36)
rs = resizeTask(wb, 'A-1', 0, 'end', 2, cal)                              // extend Thursday to 19:00: pulls 1 h back from Friday
assert.deepEqual(get(rs, 'A-1').segments.map(span), ['2026-11-12 09:00-19:00', '2026-11-13 09:00-17:00'])
assert.equal(get(rs, 'A-1').durationSlots, 36)
assert.equal(rs.overtimeEnabled, true)
// last segment: nothing to pull, so total effort grows; shrinking it back removes the added effort first
rs = resizeTask(wb, 'A-1', 1, 'end', 4, cal)
assert.equal(get(rs, 'A-1').durationSlots, 40)
assert.equal(get(rs, 'A-1').baseSlots, 36)
rs = resizeTask(rs, 'A-1', 1, 'end', -4, cal)
assert.deepEqual(get(rs, 'A-1').segments.map(span), ['2026-11-12 09:00-18:00', '2026-11-13 09:00-18:00'])
// edges stay inside the day, minimum 30 minutes
rs = resizeTask(wb, 'A-1', 0, 'start', -100, cal)
assert.equal(span(get(rs, 'A-1').segments[0]!).slice(0, 16), '2026-11-12 00:00')
rs = resizeTask(arranged(1), 'A-1', 0, 'start', 100, cal)
assert.equal(span(get(rs, 'A-1').segments[0]!), '2026-11-12 17:30-18:00', 'cannot shrink below one slot')
// start edge of a later day does not move earlier days
rs = resizeTask(wb, 'A-1', 1, 'start', 2, cal)
assert.equal(span(get(rs, 'A-1').segments[0]!), '2026-11-12 09:00-18:00')

// placeTask / manual entry
let pend = mk([['n', 1], ['u', 1]])
pend = configure(pend, 'A-1', [])
assert.deepEqual(placeableTasks(pend.tasks).map(t => t.id), ['A-1', 'A-2'], 'a task is placeable with or without saved prerequisites')
const placed = placeTask(pend, 'A-1', 'Device D', at('2026-11-16', 9), cal)
assert.equal(get(placed, 'A-1').arranged, true)
assert.equal(get(placed, 'A-1').status, 'pending_dispatch')
assert.deepEqual(placeableTasks(placed.tasks).map(t => t.id), ['A-2'], 'the placed task leaves the list; the other still waits')
for (const r of [0, 0.5, 0.999]) {
  const spot = randomPlacement(pend, get(pend, 'A-2'), '2026-11-16', cal, () => r)
  assert.ok(cal.catalog.includes(spot.equipment), 'a random placement uses a catalogue device')
  const placedRandom = get(placeTask(pend, 'A-2', spot.equipment, spot.startSlot, cal), 'A-2')
  assert.equal(laneDate(placedRandom), '2026-11-16', 'a random placement stays on the requested date')
}
const noRelations = placeTask(pend, 'A-2', 'Device D', at('2026-11-16', 9), cal)
assert.deepEqual([get(noRelations, 'A-2').arranged, get(noRelations, 'A-2').relationsConfigured, get(noRelations, 'A-2').status], [true, false, 'pending_dispatch'], 'a task with no saved prerequisites can be placed by hand')
throws(() => placeTask({ ...pend, tasks: pend.tasks.map(t => t.id === 'A-2' ? { ...t, status: 'running' as const } : t) }, 'A-2', 'Device D', 0, cal), /running or finished/)
const manual = setTaskSchedule(placed, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-17', 10), durationSlots: 6 }, cal)
assert.equal(span(get(manual, 'A-1').segments[0]!), '2026-11-17 10:00-13:00')
assert.equal(get(manual, 'A-1').baseSlots, 6)
// pending_allocation task from a failed arrangement can be placed by hand
const failedFirst = completeArrangement({ ...configure(mk([['p', 1], ['q', 1]]), 'A-2', ['A-1']), tasks: configure(mk([['p', 1], ['q', 1]]), 'A-2', ['A-1']).tasks.map(t => t.id === 'A-1' ? { ...t, arranged: true, status: 'pending_allocation' as const } : t) }, 'sat-a', TODAY, cal).state
assert.equal(get(failedFirst, 'A-2').status, 'pending_allocation')
assert.equal(get(placeTask(failedFirst, 'A-2', 'Device A', at('2026-11-20', 9), cal), 'A-2').status, 'pending_dispatch')

// read-only tasks
const runningState = { ...wb, tasks: wb.tasks.map(t => ({ ...t, status: 'running' as const })) }
throws(() => shiftTask(runningState, 'A-1', 48, undefined, cal), /read-only/)
throws(() => resizeTask(runningState, 'A-1', 0, 'end', 2, cal), /read-only/)
const dispatched = { ...wb, tasks: wb.tasks.map(t => ({ ...t, status: 'dispatched' as const })) }
assert.equal(get(shiftTask(dispatched, 'A-1', 48, undefined, cal), 'A-1').status, 'pending_dispatch', 'editing a dispatched task returns it to pending dispatch')

// global overtime switch
let ot = shiftTask(arranged(1), 'A-1', 2, undefined, cal)
assert.deepEqual(tasksWithOvertime(ot, cal).map(t => t.id), ['A-1'])
throws(() => setOvertimeEnabled(ot, false, cal), /A-1 still has time outside working hours/)
ot = shiftTask(ot, 'A-1', -2, undefined, cal)
assert.equal(setOvertimeEnabled(ot, false, cal).overtimeEnabled, false, 'allowed once the task is back in working time')
assert.equal(setOvertimeEnabled(ot, true, cal).overtimeEnabled, true)

// validation
const v = completeArrangement(configure(configure(mk([['p', 1], ['q', 1]]), 'A-1', []), 'A-2', ['A-1']), 'sat-a', TODAY, cal).state
assert.equal(validateTasks(v.tasks, S, cal).length, 0)
const clashState = shiftTask(v, 'A-2', -192, 'Device B', cal)
assert.ok(validateTasks(clashState.tasks, S, cal).some(i => i.title === 'Starts before its prerequisite ends'))
const same = setTaskSchedule(v, 'A-2', { equipment: get(v, 'A-1').equipment!, startSlot: get(v, 'A-1').startSlot!, durationSlots: 18 }, cal)
const kinds = validateTasks(same.tasks, S, cal).map(i => i.title)
assert.ok(kinds.includes('Device used twice') && kinds.includes('Starts before its prerequisite ends'))
assert.ok(blocking(validateTasks(same.tasks, S, cal)).length >= 2)
const maint = setTaskSchedule(v, 'A-1', { equipment: 'Device B', startSlot: at('2026-11-18', 9), durationSlots: 18 }, DEMO_CALENDAR)
assert.ok(validateTasks(maint.tasks, S, DEMO_CALENDAR).some(i => i.title === 'Scheduled during maintenance'))
assert.ok(validateTasks(shiftTask(v, 'A-1', 2, undefined, cal).tasks, S, cal).some(i => i.severity === 'hint' && i.title === 'Manual overtime'))
// short buffer is a hint, not a block
const tight = setTaskSchedule(v, 'A-2', { equipment: 'Device B', startSlot: get(v, 'A-1').endSlot! + 2, durationSlots: 18 }, cal)
const tightIssues = validateTasks(tight.tasks, S, cal)
assert.ok(tightIssues.some(i => i.title === 'Short preparation buffer') && !blocking(tightIssues).length)
assert.ok(validateTasks(failedFirst.tasks, S, cal).some(i => i.title === 'No time or device yet'))

// publish
const published = publishPlan(v, new Date('2026-11-12T00:00:00Z'))
assert.equal(published.monitorPlan?.version, 1)
assert.equal(publishPlan(published).monitorPlan?.version, 2)
const snapshotStart = published.monitorPlan!.tasks[0]!.startSlot
shifted = shiftTask(published, 'A-1', 48, undefined, cal)
assert.equal(shifted.monitorPlan!.tasks[0]!.startSlot, snapshotStart, 'later draft edits do not change the published snapshot')
assert.equal(segmentLength(get(v, 'A-1').segments), 18)

// datetime-local conversion
import { inputToSlot, slotToInput } from '../app/utils/planning/time.ts'
assert.equal(slotToInput(inputToSlot('2026-11-12T09:30')), '2026-11-12T09:30')
throws(() => inputToSlot('2026-11-12T09:15'), /30-minute/)
throws(() => inputToSlot('2026-11-12'), /complete/)

// ---- Monitoring ----
import { applyFeedback, controlExecution, controlTask, executionLines, taskControls } from '../app/utils/planning/execution.ts'
import { demoFeedback, feedbackProgress, hasFeedbackDialog, normalizeFeedback } from '../app/utils/planning/feedback.ts'
import { cellsBySatellite, firstDate, isNotExecuted, monthDates } from '../app/utils/planning/monitor.ts'

const feedbackOf = (taskStatus: string | null, ...statuses: string[]) => ({ source: 'x', receivedAt: '2026-11-12T02:30:00Z', taskStatus, stages: statuses.map((status, i) => ({ id: `s${i}`, name: `Stage ${i}`, status })) })
const NOW = '2026-11-12T01:00:00.000Z'
// A-1 (Thu), A-2 after A-1 (Mon), A-3 independent today; A-4 independent but tomorrow
const mon0 = (() => {
  let m = mk([['one', 1], ['two', 1], ['three', 1], ['four', 1]])
  for (const [id, preds] of [['A-1', []], ['A-2', ['A-1']], ['A-3', []], ['A-4', []]] as Array<[string, string[]]>) m = configure(m, id, preds)
  m = setRequestedDate(m, 'A-4', '2026-11-13')
  return publishPlan(completeArrangement(m, 'sat-a', TODAY, cal).state)
})()
const lines = executionLines(mon0.monitorPlan!, mon0.monitorRuns, TODAY)
assert.deepEqual(lines.map(l => [l.headTaskId, l.taskIds.sort().join('+'), l.state, l.actions.join()]), [['A-1', 'A-1', 'idle', 'start'], ['A-3', 'A-3', 'idle', 'start']], 'A-2 is on Monday, A-4 tomorrow: not in today\'s lines')

// grouping: prerequisites that both run today form one line with the earliest task as head
let grp = configure(mk([['x', 1], ['y', 1]]), 'A-1', [])
grp = configure(grp, 'A-2', ['A-1'])
grp = publishPlan(setTaskSchedule(setTaskSchedule(completeArrangement(grp, 'sat-a', TODAY, cal).state, 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 6 }, cal), 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 13), durationSlots: 6 }, cal))
const gl = executionLines(grp.monitorPlan!, grp.monitorRuns, TODAY)
assert.equal(gl.length, 1)
assert.deepEqual([gl[0]!.headTaskId, gl[0]!.taskIds.sort().join('+')], ['A-1', 'A-1+A-2'])

// start: checks
throws(() => controlExecution({ ...grp, monitorPlan: null }, 'A-1', 'start', TODAY, NOW, cal), /Save the arrangement first/)
throws(() => controlExecution(grp, 'A-2', 'start', TODAY, NOW, cal), /head task/)
throws(() => controlExecution(grp, 'A-1', 'pause', TODAY, NOW, cal), /has changed/)
assert.doesNotThrow(() => controlExecution(shiftTask(grp, 'A-1', 2, undefined, cal), 'A-1', 'start', TODAY, NOW, cal), 'unsaved schedule changes do not stop a line: the time is confirmed with the operator')
assert.doesNotThrow(() => controlExecution({ ...grp, strategy: { ...grp.strategy, taskBufferDays: 2 } }, 'A-1', 'start', TODAY, NOW, cal), 'nor do unsaved strategy changes')
const ext = mk([['x', 1], ['y', 1]])
let extState = configure(configure(ext, 'A-1', []), 'A-2', ['A-1'])
extState = completeArrangement(extState, 'sat-a', TODAY, cal).state
extState = publishPlan(setTaskSchedule(setTaskSchedule(extState, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-13', 9), durationSlots: 18 }, cal), 'A-2', { equipment: 'Device B', startSlot: at(TODAY, 9), durationSlots: 18 }, cal))
assert.doesNotThrow(() => controlExecution(extState, 'A-2', 'start', TODAY, NOW, cal), 'a prerequisite that has not succeeded does not hold a task back in the front end')
const blockedLine = publishPlan(setTaskSchedule(setTaskSchedule(mon0, 'A-3', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 18 }, cal), 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 18 }, cal))
assert.doesNotThrow(() => controlExecution(blockedLine, 'A-1', 'start', TODAY, NOW, cal), 'a schedule problem is shown as an issue, it does not stop the start')

// start / stop / continue / end
let run = controlExecution(grp, 'A-1', 'start', TODAY, NOW, cal)
assert.deepEqual([get(run, 'A-1').status, get(run, 'A-2').status], ['running', 'pending_dispatch'], 'only the head is eligible; A-2 waits for A-1')
assert.equal(run.monitorPlan!.tasks.find(t => t.id === 'A-1')!.status, 'running', 'status is published to the snapshot')
assert.equal(grp.tasks.find(t => t.id === 'A-1')!.status, 'pending_dispatch', 'input state is untouched')
assert.deepEqual(executionLines(run.monitorPlan!, run.monitorRuns, TODAY)[0]!.actions, ['pause', 'end'])
throws(() => controlExecution(run, 'A-1', 'start', TODAY, NOW, cal), /has changed/)
// schedule edits are blocked on a running task
throws(() => shiftTask(run, 'A-1', 2, undefined, cal), /read-only/)
let paused = controlExecution(run, 'A-1', 'pause', TODAY, NOW, cal)
assert.equal(get(paused, 'A-1').status, 'interrupted')
assert.deepEqual(executionLines(paused.monitorPlan!, paused.monitorRuns, TODAY)[0]!.actions, ['resume', 'end'])
const resumed = controlExecution(paused, 'A-1', 'resume', TODAY, NOW, cal)
assert.equal(get(resumed, 'A-1').status, 'running')

// the backend interrupts a task by itself (a failed step, then PAUSED on the stream) while the line here is still running:
// the line must offer Continue instead of only Stop and End, and Continue resumes that task
{
  const fromStream = (st: PlanningState, report: Record<string, { taskState: string }>): PlanningState => ({
    ...st, tasks: applyLiveStatuses(st.tasks, report).tasks,
    monitorPlan: { ...st.monitorPlan!, tasks: applyLiveStatuses(st.monitorPlan!.tasks, report).tasks }
  })
  const cut = fromStream(run, { 'A-1': { taskState: 'PAUSED' } })
  assert.equal(get(cut, 'A-1').status, 'interrupted')
  const line = executionLines(cut.monitorPlan!, cut.monitorRuns, TODAY)[0]!
  assert.deepEqual([line.state, line.actions], ['paused', ['resume', 'end']], 'nothing runs any more: the line is paused and offers Continue')
  const again = controlExecution(cut, 'A-1', 'resume', TODAY, NOW, cal)
  assert.equal(get(again, 'A-1').status, 'running', 'Continue resumes a task the backend interrupted, not only ones Stop interrupted here')
  assert.equal(get(again, 'A-2').status, 'pending_dispatch', 'the successor still waits for it')
  assert.deepEqual(executionLines(again.monitorPlan!, again.monitorRuns, TODAY)[0]!.actions, ['pause', 'end'])

  // two independent tasks in one line (moved to today together): one is interrupted, the other still runs
  let pair = configure(configure(mk([['x', 1], ['y', 1]]), 'A-1', []), 'A-2', [])
  pair = completeArrangement(pair, 'sat-a', TODAY, cal).state
  pair = publishPlan(setTaskSchedule(setTaskSchedule(pair, 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 6 }, cal), 'A-2', { equipment: 'Device B', startSlot: at(TODAY, 9), durationSlots: 6 }, cal))
  pair = { ...pair, tasks: pair.tasks.map(t => ({ ...t, monitorLineId: 'batch' })), monitorPlan: { ...pair.monitorPlan!, tasks: pair.monitorPlan!.tasks.map(t => ({ ...t, monitorLineId: 'batch' })) } }
  const both = controlExecution(pair, executionLines(pair.monitorPlan!, pair.monitorRuns, TODAY)[0]!.headTaskId, 'start', TODAY, NOW, cal)
  const head = executionLines(both.monitorPlan!, both.monitorRuns, TODAY)[0]!.headTaskId
  const other = head === 'A-1' ? 'A-2' : 'A-1'
  const half = fromStream(both, { [other]: { taskState: 'PAUSED' } })
  const mixed = executionLines(half.monitorPlan!, half.monitorRuns, TODAY)[0]!
  assert.deepEqual([mixed.state, mixed.actions], ['running', ['pause', 'resume', 'end']], 'another task still runs: Stop stays, Continue is added')
  const back = controlExecution(half, head, 'resume', TODAY, NOW, cal)
  assert.deepEqual([get(back, head).status, get(back, other).status], ['running', 'running'], 'Continue changes only the interrupted task')
}

// prerequisites edited on the board follow into the saved monitoring plan, so a reload (which takes the plan's links when the
// backend returns none) cannot bring back a removed link
{
  let rel = configure(configure(mk([['x', 1], ['y', 1]]), 'A-1', []), 'A-2', ['A-1'])
  rel = publishPlan(completeArrangement(rel, 'sat-a', TODAY, cal).state)
  assert.deepEqual(rel.monitorPlan!.tasks.find(t => t.id === 'A-2')!.predecessors, ['A-1'])
  const cut = updateRelations(rel, 'A-2', [])
  assert.deepEqual([get(cut, 'A-2').predecessors, cut.monitorPlan!.tasks.find(t => t.id === 'A-2')!.predecessors], [[], []], 'removed on the board and in the plan')
  const again = updateRelations(cut, 'A-2', ['A-1'])
  assert.deepEqual(again.monitorPlan!.tasks.find(t => t.id === 'A-2')!.predecessors, ['A-1'], 'added back in both')
  assert.equal(updateRelations(rel, 'A-2', ['A-1']).monitorPlan, rel.monitorPlan, 'no change: the plan is left as it is')
}

// per-task controls: every task has its own buttons, and Run moves along the line as tasks complete.
// A-1 first; A-2 and A-3 both follow A-1; all three work today.
{
  const fromStream = (st: PlanningState, report: Record<string, { taskState: string }>): PlanningState => ({
    ...st, tasks: applyLiveStatuses(st.tasks, report).tasks,
    monitorPlan: { ...st.monitorPlan!, tasks: applyLiveStatuses(st.monitorPlan!.tasks, report).tasks }
  })
  const setStatus = (st: PlanningState, id: string, status: PlanningState['tasks'][number]['status']): PlanningState => ({
    ...st, tasks: st.tasks.map(t => t.id === id ? { ...t, status } : t),
    monitorPlan: { ...st.monitorPlan!, tasks: st.monitorPlan!.tasks.map(t => t.id === id ? { ...t, status } : t) }
  })
  let tri = configure(configure(configure(mk([['x', 1], ['y', 1], ['z', 1]]), 'A-1', []), 'A-2', ['A-1']), 'A-3', ['A-1'])
  tri = completeArrangement(tri, 'sat-a', TODAY, cal).state
  tri = setTaskSchedule(tri, 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 6 }, cal)
  tri = setTaskSchedule(tri, 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 13), durationSlots: 6 }, cal)
  tri = publishPlan(setTaskSchedule(tri, 'A-3', { equipment: 'Device B', startSlot: at(TODAY, 13), durationSlots: 6 }, cal))
  const acts = (st: PlanningState) => Object.fromEntries(['A-1', 'A-2', 'A-3'].map(id => [id, taskControls(st.monitorPlan!, st.monitorRuns, TODAY).get(id)?.actions.join() ?? '-']))

  // The backend starts tasks at their time: a waiting task has no Run button, and neither has a completed one.
  assert.deepEqual(acts(tri), { 'A-1': '', 'A-2': '', 'A-3': '' }, 'waiting tasks are started by the backend, not from here')
  throws(() => controlTask(tri, 'A-1', 'start', TODAY, NOW), /has changed/)
  const started = fromStream(tri, { 'A-1': { taskState: 'RUNNING' } })
  assert.deepEqual([get(started, 'A-1').status, get(started, 'A-2').status], ['running', 'pending_dispatch'], 'the stream reports the backend starting A-1')
  assert.deepEqual(acts(started), { 'A-1': 'pause,end', 'A-2': '', 'A-3': '' }, 'a running task can be stopped or ended')
  assert.deepEqual(acts(fromStream(started, { 'A-1': { taskState: 'PAUSED' } })), { 'A-1': 'resume,end', 'A-2': '', 'A-3': '' }, 'interrupted: Continue restarts it')
  const paused = controlTask(started, 'A-1', 'pause', TODAY, NOW)
  assert.equal(get(paused, 'A-1').status, 'interrupted')
  assert.equal(get(controlTask(paused, 'A-1', 'resume', TODAY, NOW), 'A-1').status, 'running', 'Continue')

  const done = fromStream(started, { 'A-1': { taskState: 'COMPLETED' } })
  assert.deepEqual(acts(done), { 'A-1': '', 'A-2': '', 'A-3': '' }, 'completed: no button; the tasks after it wait for the backend')
  const second = fromStream(done, { 'A-2': { taskState: 'RUNNING' } })
  assert.deepEqual(acts(second), { 'A-1': '', 'A-2': 'pause,end', 'A-3': '' })

  // Run again (failed or ended: work cut short) is offered only while no task after it has completed
  assert.deepEqual(acts(setStatus(done, 'A-1', 'failed')), { 'A-1': 'start,end', 'A-2': '', 'A-3': '' }, 'a failed task can run again')
  assert.equal(acts(setStatus(tri, 'A-1', 'ended'))['A-1'], 'start', 'an ended task can run again')
  assert.equal(get(controlTask(setStatus(tri, 'A-1', 'ended'), 'A-1', 'start', TODAY, NOW), 'A-1').status, 'running')
  const followerDone = fromStream(second, { 'A-2': { taskState: 'COMPLETED' } })
  assert.equal(acts(setStatus(followerDone, 'A-1', 'ended'))['A-1'], '', 'not once a task after it has completed')
  throws(() => controlTask(followerDone, 'A-1', 'reload', TODAY, NOW), /has changed/, 'no Reload any more')
  // a task that does not work today has no buttons
  assert.equal(taskControls(mon0.monitorPlan!, mon0.monitorRuns, TODAY).has('A-4'), false)
  throws(() => controlTask(mon0, 'A-4', 'start', TODAY, NOW), /working today/)
}

// feedback: success in a running line starts the waiting successor
let fb = applyFeedback(resumed, 'A-1', feedbackOf('succeeded', 'succeeded', 'succeeded'))
assert.deepEqual([get(fb, 'A-1').status, get(fb, 'A-2').status], ['succeeded', 'running'])
assert.equal(fb.monitorPlan!.tasks.find(t => t.id === 'A-1')!.feedback?.stages.length, 2)
assert.equal(get(fb, 'A-1').executionLineState, 'running')
// failure marks the line failed; only End remains; the successor never starts
let failedRun = applyFeedback(resumed, 'A-1', feedbackOf('failed', 'succeeded', 'failed'))
assert.equal(get(failedRun, 'A-1').status, 'failed')
assert.equal(get(failedRun, 'A-2').status, 'pending_dispatch')
assert.deepEqual(executionLines(failedRun.monitorPlan!, failedRun.monitorRuns, TODAY)[0]!.actions, ['start', 'end'])
// end: unfinished -> ended, finished results kept; late reports update feedback but never reopen
let ended = controlExecution(fb, 'A-1', 'end', TODAY, NOW, cal)
assert.deepEqual([get(ended, 'A-1').status, get(ended, 'A-2').status], ['succeeded', 'ended'])
const late = applyFeedback(ended, 'A-2', feedbackOf('running', 'succeeded', 'running'))
assert.equal(get(late, 'A-2').status, 'ended')
assert.equal(get(late, 'A-2').feedback?.stages.length, 2, 'stages still update')
assert.equal(executionLines(late.monitorPlan!, late.monitorRuns, TODAY)[0]!.state, 'ended')
assert.deepEqual(executionLines(late.monitorPlan!, late.monitorRuns, TODAY)[0]!.actions, ['start'])
// a completed line offers only Stop (the backend runs a finished task again only after a Stop); after it, Start is back
{
  const done = applyFeedback(applyFeedback(fb, 'A-2', feedbackOf('succeeded', 'succeeded', 'succeeded')), 'A-1', feedbackOf('succeeded', 'succeeded', 'succeeded'))
  const line = executionLines(done.monitorPlan!, done.monitorRuns, TODAY)[0]!
  assert.deepEqual([line.state, line.actions], ['completed', ['end']])
  throws(() => controlExecution(done, 'A-1', 'start', TODAY, NOW, cal), /has changed/)
  const stopped = controlExecution(done, 'A-1', 'end', TODAY, NOW, cal)
  assert.deepEqual([get(stopped, 'A-1').status, get(stopped, 'A-2').status], ['ended', 'ended'], 'both finished tasks change, so the backend is told about both')
  assert.deepEqual(executionLines(stopped.monitorPlan!, stopped.monitorRuns, TODAY)[0]!.actions, ['start'])
  // the stream may go on reporting "completed" after the Stop: the line stays stopped
  const stale = applyFeedback(stopped, 'A-1', feedbackOf('succeeded', 'succeeded', 'succeeded'))
  assert.deepEqual(executionLines(stale.monitorPlan!, stale.monitorRuns, TODAY)[0]!.actions, ['start'])
  assert.equal(get(controlExecution(stopped, 'A-1', 'start', TODAY, NOW, cal), 'A-1').status, 'running')
}
// a finished task is never moved back by a stale report
assert.equal(get(applyFeedback(fb, 'A-1', feedbackOf('running', 'running')), 'A-1').status, 'succeeded')
// a paused line ignores a stale "running"
assert.equal(get(applyFeedback(paused, 'A-1', feedbackOf('running', 'running')), 'A-1').status, 'interrupted')
throws(() => applyFeedback(fb, 'Z-9', feedbackOf(null, 'succeeded')), /does not exist/)

// feedback validation + progress + dialog availability
throws(() => normalizeFeedback(null), /no stages/)
throws(() => normalizeFeedback({ stages: [] }), /no stages/)
throws(() => normalizeFeedback(feedbackOf(null, 'bogus')), /invalid ID, name or status/)
throws(() => normalizeFeedback({ stages: [{ id: 'a', name: 'A', status: 'succeeded' }, { id: 'a', name: 'B', status: 'succeeded' }] }), /repeats/)
throws(() => normalizeFeedback(feedbackOf('weird', 'succeeded')), /invalid task status/)
throws(() => normalizeFeedback({ stages: [{ id: 'a', name: 'A', status: 'succeeded', startedAt: 'yesterday-ish' }] }), /timestamp/)
assert.equal(normalizeFeedback({ stages: [{ id: 'a', name: 'A', status: 'skipped' }] }).source, 'Downstream execution system')
assert.equal(feedbackProgress(normalizeFeedback(feedbackOf(null, 'succeeded', 'skipped', 'running', 'not_started')))!.completed, 2, 'succeeded and skipped count as completed')
assert.match(feedbackProgress(normalizeFeedback(feedbackOf(null, 'succeeded', 'failed')))!.label, /Step 2 of 2 · Stage 1 · failed/)
assert.equal(feedbackProgress(null), null)
assert.equal(demoFeedback({ status: 'pending_dispatch' }), null)
assert.equal(demoFeedback({ status: 'succeeded' })!.stages.every(x => x.status === 'succeeded'), true)
assert.equal(hasFeedbackDialog({ status: 'pending_dispatch' }), false)
assert.equal(hasFeedbackDialog({ status: 'ended' }), true)

// calendar cells: one card per working day, continuation flags, orange for earlier unexecuted work
const multi = publishPlan(completeArrangement(configure(mk([['m', 3]]), 'A-1', []), 'sat-a', TODAY, cal).state)
const cells = cellsBySatellite(multi.monitorPlan!, 'sat-a', '2026-11-13')
assert.deepEqual([...cells.keys()], ['2026-11-12', '2026-11-13', '2026-11-16'])
assert.deepEqual(cells.get('2026-11-12')!.map(c => [c.continuesFromPrev, c.continuesToNext, c.overdue]), [[false, true, true]])
assert.deepEqual(cells.get('2026-11-16')!.map(c => [c.continuesFromPrev, c.continuesToNext, c.overdue]), [[true, false, false]])
assert.equal(cells.get('2026-11-13')![0]!.overdue, false, 'today is not earlier')
assert.equal(isNotExecuted({ status: 'running' }), false)
assert.equal(cellsBySatellite(multi.monitorPlan!, 'sat-b', TODAY).size, 0)
const cancelledPlan = { ...multi.monitorPlan!, tasks: multi.monitorPlan!.tasks.map(t => ({ ...t, status: 'cancelled' as const })) }
assert.equal(cellsBySatellite(cancelledPlan, 'sat-a', TODAY).size, 0, 'cancelled tasks are omitted from the calendar')
assert.equal(firstDate(get(multi, 'A-1')), '2026-11-12')
assert.equal(monthDates('2026-02-10').length, 28)
assert.equal(monthDates('2026-11-30')[0], '2026-11-01')

// ---- Overview and equipment ----
import { deviceNames, deviceRow, ganttGroups, ganttRange, latestFinishDate, summarize, weeksToCover, windowDates } from '../app/utils/planning/overview.ts'

let ov = createTask(createTask(createTask(initialState(), { satelliteId: 'sat-a', name: 'Thermal vacuum', plannedHours: 9 }).state, { satelliteId: 'sat-a', name: 'Vibration', plannedHours: 18 }).state, { satelliteId: 'sat-b', name: 'Antenna', plannedHours: 9 }).state
ov = configure(configure(configure(ov, 'A-1', []), 'A-2', []), 'B-1', [])
ov = completeArrangement(ov, 'sat-a', TODAY, cal).state
ov = completeArrangement(ov, 'sat-b', TODAY, cal).state
ov = { ...ov, tasks: ov.tasks.map(t => t.id === 'A-1' ? { ...t, status: 'running' as const } : t) }
ov = createTask(ov, { satelliteId: 'sat-a', name: 'Late idea', plannedHours: 9 }).state

let sums = summarize(ov, '')
assert.deepEqual(sums.map(x => [x.satellite.id, x.total, x.running.map(t => t.id), x.pendingArrangement, x.pendingAllocation]), [['sat-a', 3, ['A-1'], 1, 0], ['sat-b', 1, [], 0, 0], ['sat-c', 0, [], 0, 0]])
sums = summarize(ov, 'satellite b')
assert.deepEqual(sums.map(x => [x.satellite.id, x.tasks.length]), [['sat-b', 1]], 'a satellite-name match shows all of its tasks')
sums = summarize(ov, 'vibr')
assert.deepEqual(sums.map(x => [x.satellite.id, x.tasks.map(t => t.id)]), [['sat-a', ['A-2']]], 'a task match narrows to that task and hides other satellites')
assert.equal(sums[0]!.total, 3, 'card totals still count every task')
assert.deepEqual(summarize(ov, 'B-1').map(x => x.satellite.id), ['sat-b'], 'search by task ID')
assert.deepEqual(summarize(ov, 'nothing'), [])

const groups = ganttGroups(summarize(ov, ''))
assert.deepEqual(groups[0]!.bars.map(b => [b.task.id, b.start, b.end]), [['A-1', '2026-11-12', '2026-11-12'], ['A-2', '2026-11-12', '2026-11-13']])
assert.deepEqual(groups[0]!.unscheduled.map(t => t.id), ['A-3'], 'unscheduled tasks are listed apart from the bars')
const range = ganttRange(groups, TODAY)
assert.equal(range.start, '2026-11-09', 'week aligned, covers today')
assert.ok(dayIndex(range.end) - dayIndex(range.start) >= 27)
assert.equal(ganttRange([], TODAY).start, '2026-11-09')

// equipment occupancy
assert.equal(latestFinishDate(ov.tasks), '2026-11-13')
assert.equal(latestFinishDate([]), null)
assert.equal(weeksToCover('2026-11-09', '2026-11-13'), 3)
assert.equal(weeksToCover('2026-11-09', '2026-12-20'), 6)
assert.equal(weeksToCover('2026-11-09', '2027-12-20'), 26, 'extension is capped')
assert.equal(weeksToCover('2026-11-09', null), 3)
assert.equal(windowDates('2026-11-09', 3).length, 21)
assert.ok(deviceNames(ov.tasks, cal).includes('Device H'), 'idle devices are listed')
const names = deviceNames(ov.tasks, cal)
const win = windowDates('2026-11-09', 3)
const rowFor = (dev: string) => deviceRow(ov.tasks, DEMO_CALENDAR, ov, dev, win)
const idle = rowFor('Device H')
assert.ok(idle.every(c => !c.entries.length && !c.overlap))
assert.equal(idle.find(c => c.date === '2026-11-14')!.working, false, 'weekend is non-working')
assert.equal(rowFor('Device B').find(c => c.date === '2026-11-18')!.maintenance, 'Maintenance')
// same device, same date, different times: shown separately and NOT an overlap
let two = createTask(createTask(initialState(), { satelliteId: 'sat-a', name: 'x', plannedHours: 9 }).state, { satelliteId: 'sat-a', name: 'y', plannedHours: 9 }).state
two = configure(configure(two, 'A-1', []), 'A-2', [])
two = setTaskSchedule(two, 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 6 }, DEMO_CALENDAR)   // 09:00-12:00
two = setTaskSchedule(two, 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 13), durationSlots: 6 }, DEMO_CALENDAR)  // 13:00-16:00
let cell = deviceRow(two.tasks, DEMO_CALENDAR, two, 'Device A', win).find(c => c.date === TODAY)!
assert.deepEqual([cell.entries.map(e => e.task.id), cell.overlap], [['A-1', 'A-2'], false])
two = setTaskSchedule(two, 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 11), durationSlots: 6 }, DEMO_CALENDAR)  // 11:00-14:00 overlaps 09-12
cell = deviceRow(two.tasks, DEMO_CALENDAR, two, 'Device A', win).find(c => c.date === TODAY)!
assert.equal(cell.overlap, true)
// a multi-day task is booked on each of its days, and only once as a task
const multiDay = deviceRow(ov.tasks, DEMO_CALENDAR, ov, ov.tasks.find(t => t.id === 'A-2')!.equipment!, win)
assert.deepEqual(multiDay.filter(c => c.entries.some(e => e.task.id === 'A-2')).map(c => c.date), ['2026-11-12', '2026-11-13'])
// cancelled tasks do not occupy equipment
const cancelled = { ...ov, tasks: ov.tasks.map(t => ({ ...t, status: 'cancelled' as const })) }
assert.ok(names.every(n => deviceRow(cancelled.tasks, DEMO_CALENDAR, cancelled, n, win).every(c => !c.entries.length)))

// ---- Monitor edit mode ----
import { isMonitorEditable, isMonitorMovable, monitorShift, moveToToday } from '../app/utils/planning/monitorEdit.ts'

const inLine = (st: PlanningState, head: string) => executionLines(st.monitorPlan!, st.monitorRuns, TODAY).find(l => l.headTaskId === head)
const snap = (st: PlanningState, id: string) => st.monitorPlan!.tasks.find(t => t.id === id)!
// A-1 and A-2 (A-2 after A-1) were due in the past and never ran; A-3 is next Monday.
const me = (() => {
  let m = mk([['old1', 1], ['old2', 1], ['future', 1]])
  m = configure(configure(configure(m, 'A-1', []), 'A-2', ['A-1']), 'A-3', [])
  m = completeArrangement(m, 'sat-a', TODAY, cal).state
  m = setTaskSchedule(m, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-09', 9), durationSlots: 6 }, cal)    // 3 h, Mon 9th
  m = setTaskSchedule(m, 'A-2', { equipment: 'Device A', startSlot: at('2026-11-10', 9), durationSlots: 6 }, cal)    // 3 h, Tue 10th
  m = setTaskSchedule(m, 'A-3', { equipment: 'Device B', startSlot: at('2026-11-16', 9), durationSlots: 18 }, cal)
  return publishPlan(m)
})()
assert.equal(isMonitorEditable(get(me, 'A-3')), true)
assert.equal(isMonitorEditable({ ...get(me, 'A-3'), status: 'running' }), false)
assert.equal(isMonitorEditable({ ...get(me, 'A-3'), executionLineState: 'failed' }), false, 'any operated line locks its members')

// month: shift by whole days; only this task changes, in live data and in the saved snapshot
let ed = monitorShift(me, 'A-3', 48, TODAY, cal)
assert.equal(formatSlot(get(ed.state, 'A-3').startSlot), '2026-11-17 09:00')
assert.equal(formatSlot(snap(ed.state, 'A-3').startSlot), '2026-11-17 09:00')
assert.equal(snap(ed.state, 'A-1').startSlot, snap(me, 'A-1').startSlot, 'other saved schedules are untouched')
assert.deepEqual(ed.issues, [])
assert.equal(me.monitorPlan!.tasks.find(t => t.id === 'A-3')!.startSlot, at('2026-11-16', 9), 'input is not mutated')
// day: 30-minute steps; moving outside working hours is allowed and flagged as overtime
ed = monitorShift(me, 'A-3', 2, TODAY, cal)
assert.equal(formatSlot(snap(ed.state, 'A-3').startSlot), '2026-11-16 10:00')
assert.ok(ed.issues.some(i => i.title === 'Manual overtime') && ed.state.overtimeEnabled)
ed = monitorShift(me, 'A-3', 5 * 48, TODAY, cal)                                   // onto Saturday
assert.ok(ed.issues.some(i => i.title === 'Manual overtime'))
// dependency / resource problems are reported, not blocking the move
ed = monitorShift(me, 'A-3', 0, TODAY, cal)
assert.equal(ed.state, me)
const clash = setTaskSchedule(me, 'A-3', { equipment: 'Device A', startSlot: at('2026-11-17', 9), durationSlots: 18 }, cal)
const clashPub = publishPlan(clash)
const mv = monitorShift(clashPub, 'A-3', -48, TODAY, cal)                             // back onto Nov 16 - no clash on Device A that day
assert.deepEqual(mv.issues.filter(i => i.severity === 'block'), [])
// refusals
assert.doesNotThrow(() => monitorShift(me, 'A-3', -5 * 48, TODAY, cal), 'the front end does not stop a move into the past')
throws(() => monitorShift(me, 'A-3', 1.5, TODAY, cal), /30-minute/)
assert.doesNotThrow(() => monitorShift(shiftTask(me, 'A-3', 2, undefined, cal), 'A-3', 48, TODAY, cal), 'nor unsaved workbench changes')
// finished work can be moved too (its status stays); a running one cannot
const finish = (s: typeof me, status: 'succeeded' | 'running') => ({ ...s, tasks: s.tasks.map(t => t.id === 'A-3' ? { ...t, status } : t), monitorPlan: { ...s.monitorPlan!, tasks: s.monitorPlan!.tasks.map(t => t.id === 'A-3' ? { ...t, status } : t) } })
const doneState = finish(me, 'succeeded')
assert.equal(isMonitorMovable(get(doneState, 'A-3')), true)
assert.equal(isMonitorMovable(get(finish(me, 'running'), 'A-3')), true, 'a running task can be dragged too')
const movedDone = monitorShift(doneState, 'A-3', 48, TODAY, cal)
assert.equal(get(movedDone.state, 'A-3').status, 'succeeded', 'moving finished work keeps its status')
assert.equal(get(movedDone.state, 'A-3').startSlot, get(doneState, 'A-3').startSlot! + 48)
assert.equal(movedDone.state.monitorPlan!.tasks.find(t => t.id === 'A-3')!.startSlot, get(doneState, 'A-3').startSlot! + 48, 'the saved plan moves with it')
assert.doesNotThrow(() => monitorShift(doneState, 'A-3', -5 * 48, TODAY, cal), 'finished work may move into the past')
assert.equal(get(monitorShift(finish(me, 'running'), 'A-3', 48, TODAY, cal).state, 'A-3').status, 'running', 'moving a running task keeps its status')
throws(() => monitorShift({ ...me, monitorPlan: null }, 'A-3', 48, TODAY, cal), /Save the arrangement first/)
assert.doesNotThrow(() => monitorShift({ ...me, tasks: me.tasks.map(t => t.id === 'A-3' ? { ...t, status: 'running' as const } : t) }, 'A-3', 48, TODAY, cal))
throws(() => monitorShift(me, 'Z-9', 48, TODAY, cal), /Save the arrangement first/)
// an unrelated unsaved draft survives a monitor edit
const draft = shiftTask(me, 'A-1', 2, undefined, cal)
ed = monitorShift(draft, 'A-3', 48, TODAY, cal)
assert.equal(get(ed.state, 'A-1').startSlot, at('2026-11-09', 10), 'draft kept in live data')
assert.equal(snap(ed.state, 'A-1').startSlot, at('2026-11-09', 9), 'draft not published')

// Move to Today
let td = moveToToday(me, ['A-2', 'A-1'], TODAY, 'T0', cal)                      // selection order does not matter
assert.deepEqual(['A-1', 'A-2'].map(id => formatSlot(get(td, id).startSlot)), ['2026-11-12 09:00', '2026-11-12 12:00'], 'prerequisite order, back to back')
assert.deepEqual(['A-1', 'A-2'].map(id => get(td, id).durationSlots), [6, 6], 'total working time preserved')
assert.equal(get(td, 'A-1').monitorLineId, get(td, 'A-2').monitorLineId)
assert.ok(get(td, 'A-1').monitorLineId)
assert.equal(snap(td, 'A-2').startSlot, get(td, 'A-2').startSlot, 'saved plan updated')
assert.equal(get(td, 'A-3').startSlot, get(me, 'A-3').startSlot, 'unselected tasks untouched')
assert.equal(get(td, 'A-1').status, 'pending_dispatch')
const tdLines = executionLines(td.monitorPlan!, td.monitorRuns, TODAY)
assert.deepEqual(tdLines.map(l => [l.headTaskId, l.taskIds.sort().join('+')]), [['A-1', 'A-1+A-2']], 'one new line; it can be started')
assert.deepEqual(tdLines[0]!.actions, ['start'])
// a long task can start today and continue on later working days
let long = setTaskSchedule(me, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-09', 9), durationSlots: 36 }, cal)
long = moveToToday(publishPlan(long), ['A-1'], TODAY, 'T0', cal)
assert.deepEqual(get(long, 'A-1').segments.map(sg => formatSlot(sg.start).slice(0, 10)), ['2026-11-12', '2026-11-13'])
// a busy preferred device is avoided
let busy = setTaskSchedule(me, 'A-3', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 18 }, cal)
busy = moveToToday(publishPlan(busy), ['A-1'], TODAY, 'T0', cal)
assert.notEqual(get(busy, 'A-1').equipment, 'Device A')
// atomic: if one task cannot fit today, nothing changes
let full = setTaskSchedule(setTaskSchedule(me, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-09', 9), durationSlots: 18 }, cal), 'A-2', { equipment: 'Device A', startSlot: at('2026-11-10', 9), durationSlots: 18 }, cal)
full = publishPlan(full)
const beforeFull = JSON.stringify(full)
throws(() => moveToToday(full, ['A-1', 'A-2'], TODAY, 'T0', cal), /No free time today for A-2/)
assert.equal(JSON.stringify(full), beforeFull)
// other refusals
throws(() => moveToToday(me, [], TODAY, 'T0', cal), /at least one/)
throws(() => moveToToday(me, ['A-3'], TODAY, 'T0', cal), /not from an earlier day/)
assert.doesNotThrow(() => moveToToday(shiftTask(me, 'A-1', 2, undefined, cal), ['A-1'], TODAY, 'T0', cal), 'unsaved workbench changes do not stop Move to Today')
throws(() => moveToToday({ ...me, tasks: me.tasks.map(t => t.id === 'A-1' ? { ...t, status: 'failed' as const } : t) }, ['A-1'], TODAY, 'T0', cal), /read-only/)
// a task already running today is not pulled into the batch and the moved line stays separate from other lines
let withToday = setTaskSchedule(me, 'A-3', { equipment: 'Device C', startSlot: at(TODAY, 14), durationSlots: 6 }, cal)
withToday = { ...withToday, tasks: withToday.tasks.map(t => t.id === 'A-3' ? { ...t, predecessors: ['A-2'] } : t) }
withToday = moveToToday(publishPlan(withToday), ['A-1', 'A-2'], TODAY, 'T0', cal)
const split = executionLines(withToday.monitorPlan!, withToday.monitorRuns, TODAY)
assert.equal(split.length, 2, 'A-3 depends on A-2 but is on its own line; A-2 stays a launch condition')
assert.deepEqual(split.map(l => l.taskIds.sort().join('+')).sort(), ['A-1+A-2', 'A-3'])

// ---- Task tree placement and repeats ----
import { copyName, placeFromTree } from '../app/utils/planning/treePlacement.ts'
import { MAX_TASK_NAME } from '../app/utils/planning/tasks.ts'

const tp = (() => {
  let m = mk([['done', 1], ['next', 1], ['other', 1], ['failed', 1]])
  m = configure(configure(configure(configure(m, 'A-1', []), 'A-2', []), 'A-3', []), 'A-4', ['A-3'])
  m = completeArrangement(m, 'sat-a', TODAY, cal).state
  m = setTaskSchedule(m, 'A-1', { equipment: 'Device A', startSlot: at('2026-11-09', 9), durationSlots: 18 }, cal)
  m = setTaskSchedule(m, 'A-2', { equipment: 'Device B', startSlot: at('2026-11-16', 9), durationSlots: 18 }, cal)
  m = setTaskSchedule(m, 'A-3', { equipment: 'Device C', startSlot: at('2026-11-17', 9), durationSlots: 6 }, cal)
  m = setTaskSchedule(m, 'A-4', { equipment: 'Device C', startSlot: at('2026-11-19', 9), durationSlots: 6 }, cal)
  const fb = normalizeFeedback(feedbackOf('succeeded', 'succeeded', 'succeeded'))
  m = { ...m, tasks: m.tasks.map(t => t.id === 'A-1' ? { ...t, status: 'succeeded' as const, feedback: fb, executionLineId: 'run-1', executionLineState: 'completed' as const } : t.id === 'A-4' ? { ...t, status: 'failed' as const } : t) }
  return publishPlan(m)
})()
const place = (st: PlanningState, id: string, sat: string, date: string, slot: number | null = null) => placeFromTree(st, id, sat, date, slot, TODAY, 'AT0', cal)

// a drop of any task makes a new copy: the original, its owner, history and feedback are untouched
const rep = place(tp, 'A-1', 'sat-a', '2026-11-13')
assert.deepEqual([rep.task.id, rep.task.status, rep.task.feedback, rep.task.executionLineId, rep.task.repeatOf, rep.task.satelliteId], ['A-1-R1', 'pending_dispatch', null, null, 'A-1', 'sat-a'])
assert.match(rep.task.name, /^done_[A-Z0-9]{6}$/)
assert.equal(formatSlot(rep.task.startSlot), '2026-11-13 09:00')
assert.equal(rep.task.durationSlots, 18)
assert.equal(JSON.stringify(get(rep.state, 'A-1')), JSON.stringify(get(tp, 'A-1')), 'original is unchanged')
assert.equal(rep.state.tasks.length, tp.tasks.length + 1)
assert.ok(snap(rep.state, 'A-1-R1'), 'the new task is published')
assert.equal(rep.state.monitorPlan!.tasks.length, tp.monitorPlan!.tasks.length + 1)
assert.equal(place(rep.state, 'A-1', 'sat-a', '2026-11-16').task.id, 'A-1-R2', 'numbering counts against the original')
assert.equal(createTask(rep.state, { satelliteId: 'sat-a', name: 'n', plannedHours: 9 }).task.id, 'A-5', 'R IDs do not disturb normal numbering')
assert.equal(copyName('x_AB12CD', () => 0.5).split('_').length, 2, 'an earlier random id is replaced, not stacked')
assert.ok(copyName('n'.repeat(200)).length <= MAX_TASK_NAME)
// waiting, running and line-locked tasks are copied too; they stay exactly as they were
const runningStateP = publishPlan({ ...tp, tasks: tp.tasks.map(t => t.id === 'A-2' ? { ...t, status: 'running' as const } : t) })
const lineLocked = { ...tp, tasks: tp.tasks.map(t => t.id === 'A-2' ? { ...t, executionLineState: 'failed' as const } : t) }
for (const st of [tp, runningStateP, lineLocked, shiftTask(tp, 'A-2', 2, undefined, cal)]) {
  const copy = place(st, 'A-2', 'sat-a', '2026-11-18')
  assert.deepEqual([copy.task.id, copy.task.status, copy.task.executionLineState, formatSlot(copy.task.startSlot)], ['A-2-R1', 'pending_dispatch', null, '2026-11-18 09:00'])
  assert.equal(JSON.stringify(get(copy.state, 'A-2')), JSON.stringify(get(st, 'A-2')))
}
// prerequisites: kept on the same satellite (as launch conditions), dropped on another
const repFailed = place(tp, 'A-4', 'sat-a', '2026-11-18')
assert.deepEqual(repFailed.task.predecessors, ['A-3'])
assert.deepEqual([place(tp, 'A-4', 'sat-b', '2026-11-18').task.predecessors, place(tp, 'A-4', 'sat-b', '2026-11-18').task.satelliteId], [[], 'sat-b'])
const todayRep = place(tp, 'A-4', 'sat-a', TODAY)
assert.doesNotThrow(() => controlExecution(todayRep.state, 'A-4-R1', 'start', TODAY, NOW, cal), 'a prerequisite outside the line does not hold the line back')
// day view: a 30-minute start is the earliest start
assert.equal(formatSlot(place(tp, 'A-2', 'sat-a', '2026-11-18', 29).task.startSlot).slice(11), '14:30')
// the copy lands on the date it was dropped on: past days, days off and full days included
for (const date of ['2026-11-11', '2026-11-14']) assert.equal(formatSlot(place(tp, 'A-2', 'sat-a', date).task.startSlot).slice(0, 10), date)
let packed = tp
for (const [i, dev] of ['Device A', 'Device B', 'Device C'].entries()) {
  packed = createTask(packed, { satelliteId: 'sat-c', name: `fill${i}`, plannedHours: 9 }).state
  packed = configure(packed, `C-${i + 1}`, [])
  packed = setTaskSchedule(packed, `C-${i + 1}`, { equipment: dev, startSlot: at('2026-11-25', 9), durationSlots: 18 }, cal)
}
assert.equal(formatSlot(place(publishPlan(packed), 'A-1', 'sat-a', '2026-11-25').task.startSlot).slice(0, 10), '2026-11-25')
assert.equal(formatSlot(place(publishPlan(packed), 'A-1', 'sat-a', '2026-11-25', 20).task.startSlot), '2026-11-25 10:00')
// what is still refused: nothing to copy, or nowhere to put it
const tpBefore = JSON.stringify(tp)
throws(() => place(tp, 'A-2', 'sat-a', '2026-02-30'), /Invalid date/)
throws(() => place(tp, 'A-2', 'nope', '2026-11-18'), /satellite row/)
throws(() => place(tp, 'Z-9', 'sat-a', '2026-11-18'), /does not exist/)
throws(() => place(tp, 'A-2', 'sat-a', '2026-11-18', 99), /30-minute/)
throws(() => placeFromTree({ ...tp, monitorPlan: null }, 'A-2', 'sat-a', '2026-11-18', null, TODAY, 'AT0', cal), /Save the arrangement first/)
assert.equal(JSON.stringify(tp), tpBefore)
// proxy safety
assert.doesNotThrow(() => placeFromTree(deepProxy0(tp), 'A-1', 'sat-a', '2026-11-13', null, TODAY, 'AT0', cal))
function deepProxy0<T extends object>(value: T): T { return new Proxy(value, { get: (t, k, r) => { const v = Reflect.get(t, k, r); return v && typeof v === 'object' ? deepProxy0(v as object) : v } }) }

// ---- Strategy settings ----
import { applyStrategy, parseStrategy, strategyImpact, type StrategyInput } from '../app/utils/planning/settings.ts'
import { setMilestone } from '../app/utils/planning/workbench.ts'

const strat = (over: Partial<StrategyInput> = {}): StrategyInput => ({ nodeOverdueDays: 3, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '18:00', taskIntervalMinutes: 15, ...over })
assert.deepEqual(parseStrategy(strat()), { nodeOverdueDays: 3, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '18:00', taskIntervalMinutes: 15 })
assert.equal(DEFAULT_STRATEGY.taskIntervalMinutes, 15, 'the task interval defaults to 15 minutes')
assert.equal(parseStrategy(strat({ taskIntervalMinutes: '0' })).taskIntervalMinutes, 0)
for (const bad of [-1, 1441, 7.5, '', 'abc']) throws(() => parseStrategy(strat({ taskIntervalMinutes: bad })), /task interval/)
assert.equal(parseStrategy(strat({ nodeOverdueDays: '7', taskBufferDays: '0' })).nodeOverdueDays, 7)
for (const bad of [0, 31, 1.5, '', 'abc']) throws(() => parseStrategy(strat({ nodeOverdueDays: bad })), /milestone threshold/)
for (const bad of [-1, 31, 0.5, '']) throws(() => parseStrategy(strat({ taskBufferDays: bad })), /preparation buffer/)
for (const bad of ['09:15', '9:00', '', '24:30']) throws(() => parseStrategy(strat({ workStart: bad })), /30-minute steps/)
throws(() => parseStrategy(strat({ workEnd: '09:00' })), /after the start/)
throws(() => parseStrategy(strat({ workStart: '18:00', workEnd: '09:00' })), /after the start/)
throws(() => parseStrategy(strat({ skipHolidays: 'yes' as unknown as boolean })), /holidays/)

// The duration is in hours: changing the working hours never changes how long a task takes; booked work keeps its time
let sg = mk([['plan', 10], ['booked', 1]])
sg = configure(configure(sg, 'A-1', []), 'A-2', [])
sg = setTaskSchedule(sg, 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 18 }, cal)
assert.equal(get(sg, 'A-1').baseSlots, 180, '90 planned hours = 180 slots')
const shortDay = applyStrategy(sg, strat({ workEnd: '17:00' }), cal)
assert.equal(get(shortDay, 'A-1').baseSlots, 180, 'a shorter working day does not shorten the task')
assert.equal(get(shortDay, 'A-1').durationSlots, 180)
assert.equal(get(shortDay, 'A-1').plannedHours, 90)
assert.equal(get(shortDay, 'A-2').baseSlots, 18)
assert.deepEqual(get(shortDay, 'A-2').segments, get(sg, 'A-2').segments)
assert.equal(get(sg, 'A-1').baseSlots, 180, 'input is not mutated')
// booked work outside the new hours becomes overtime and switches the global flag on
assert.equal(shortDay.overtimeEnabled, true)
assert.equal(applyStrategy(sg, strat({ workEnd: '19:00' }), cal).overtimeEnabled, false)
const imp = strategyImpact(sg, strat({ workEnd: '17:00' }), cal)
assert.deepEqual(imp.newOvertime, ['A-2'])
assert.equal('hoursPerDay' in imp || 'recalculated' in imp, false, 'the impact no longer talks about days or recalculated tasks')
assert.deepEqual([imp.blockingBefore, imp.blockingAfter, imp.needsRepublish], [0, 0, false])
const unchanged = strategyImpact(sg, strat(), cal)
assert.deepEqual(unchanged.newOvertime, [])
// a published plan made under another strategy must be republished
const pubPlan = publishPlan(sg)
assert.equal(strategyImpact(pubPlan, strat({ taskBufferDays: 2 }), cal).needsRepublish, true)
assert.equal(strategyImpact(pubPlan, strat(), cal).needsRepublish, false)
const changedAfterPublish = applyStrategy(pubPlan, strat({ taskBufferDays: 2 }), cal)
assert.doesNotThrow(() => controlExecution(changedAfterPublish, 'A-2', 'start', TODAY, NOW, cal))
// the new policy drives automatic allocation
let al = configure(configure(mk([['a', 1], ['b', 1]]), 'A-1', []), 'A-2', ['A-1'])
const fresh8 = completeArrangement({ ...al, strategy: parseStrategy(strat({ workStart: '10:00', workEnd: '16:00', taskBufferDays: 0 })), tasks: al.tasks.map(t => ({ ...t, baseSlots: 12, durationSlots: 12 })) }, 'sat-a', TODAY, cal).state
assert.equal(formatSlot(get(fresh8, 'A-1').startSlot), '2026-11-12 10:00')
assert.equal(formatSlot(get(fresh8, 'A-1').endSlot), '2026-11-12 16:00')
assert.equal(formatSlot(get(fresh8, 'A-2').startSlot), '2026-11-13 10:00', 'no buffer day: next working slot after the predecessor')
assert.equal(formatSlot(get(completeArrangement(al, 'sat-a', TODAY, cal).state, 'A-2').startSlot), '2026-11-16 09:00', 'default one-day buffer')
// holidays: not skipping lets work run on weekends
const weekendOn = parseStrategy(strat({ skipHolidays: false }))
const wkState = completeArrangement({ ...configure(mk([['long', 3]]), 'A-1', []), strategy: weekendOn }, 'sat-a', TODAY, cal).state
assert.equal(formatSlot(get(wkState, 'A-1').endSlot), '2026-11-14 18:00', 'Thu, Fri and Sat when weekends are not skipped')

// milestones
const ms = (st: PlanningState, date: string | null) => setMilestone(st, 'A-1', date)
let m1 = completeArrangement(configure(mk([['m', 1]]), 'A-1', []), 'sat-a', TODAY, cal).state            // ends Thu 12th 18:00
assert.equal(validateTasks(m1.tasks, S, cal).length, 0, 'no milestone, no milestone issue')
assert.equal(validateTasks(ms(m1, '2026-11-12').tasks, S, cal).length, 0, 'finishing on the milestone day is on time')
const risk = validateTasks(ms(m1, '2026-11-11').tasks, S, cal)
assert.deepEqual(risk.map(i => [i.title, i.severity]), [['Milestone at risk', 'hint']])
const over = validateTasks(ms(m1, '2026-11-09').tasks, S, cal)
assert.deepEqual(over.map(i => [i.title, i.severity]), [['Milestone overdue', 'warning']], '3 days late reaches the default threshold')
assert.match(over[0]!.detail, /3-day threshold/)
assert.equal(validateTasks(ms(m1, '2026-11-09').tasks, { ...S, nodeOverdueDays: 5 }, cal)[0]!.severity, 'hint', 'a higher threshold keeps it advisory')
assert.equal(blocking(over).length, 0, 'lateness never blocks')
assert.equal(get(ms(m1, null), 'A-1').milestone, null)
assert.equal(get(setMilestone(ms(m1, '2026-11-09'), 'A-1', null), 'A-1').milestone, null)
throws(() => ms(m1, '2026-02-30'), /valid milestone date/)
throws(() => setMilestone(m1, 'Z-9', '2026-11-12'), /does not exist/)
throws(() => setMilestone({ ...m1, tasks: m1.tasks.map(t => ({ ...t, status: 'cancelled' as const })) }, 'A-1', '2026-11-12'), /cancelled/)
assert.equal(ms(m1, null), m1, 'no change returns the same state')
assert.doesNotThrow(() => setMilestone(deepProxy0(m1), 'A-1', '2026-11-12'))
assert.doesNotThrow(() => applyStrategy(deepProxy0(sg), strat(), cal))

// ---- Navigation history ----
import { MAX_HISTORY, back as navBack, canGoBack, contextFor, normalizeQuery, pageLabel, parseStack, restorableContext, updateContext, visit as navVisit, type NavEntry } from '../app/utils/navHistory.ts'

const paths = (st: NavEntry[]) => st.map(e => e.path)
let nh: NavEntry[] = []
nh = navVisit(nh, '/')
nh = navVisit(nh, '/satellites')
nh = navVisit(nh, '/satellites')
assert.deepEqual(paths(nh), ['/', '/satellites'], 'the same page twice is one entry')
nh = navVisit(nh, '/workbench', { date: '2026-11-12' })
nh = navVisit(nh, '/workbench', { date: '2026-11-13' })
assert.deepEqual(paths(nh), ['/', '/satellites', '/workbench'], 'picking another workbench date is not a new page')
assert.deepEqual(nh[2]!.query, { date: '2026-11-13' }, 'the entry keeps the latest query')
assert.deepEqual(paths(navVisit(nh, '/nope')), paths(nh), 'unknown pages are not recorded')
nh = navVisit(nh, '/monitor')
assert.deepEqual(paths(nh), ['/', '/satellites', '/workbench', '/monitor'])
assert.equal(paths(navVisit(navVisit(nh, '/satellites'), '/monitor')).length, 6, 'revisiting pages in a new order does add entries')
// back: one page at a time, in visit order, then Overview, then disabled
let b = navBack(nh, '/monitor')!
assert.equal(b.target.path, '/workbench')
assert.deepEqual(b.target.query, { date: '2026-11-13' }, 'the workbench comes back on its date')
assert.deepEqual(paths(b.stack), ['/', '/satellites', '/workbench'])
b = navBack(navBack(b.stack, '/workbench')!.stack, '/satellites')!
assert.deepEqual([b.target.path, paths(b.stack)], ['/', ['/']])
assert.equal(navBack(b.stack, '/'), null, 'nothing before Overview: disabled')
assert.equal(canGoBack(b.stack, '/'), false)
assert.equal(canGoBack(nh, '/monitor'), true)
// no history, but not on Overview: back goes to Overview
const lone = navVisit([], '/equipment')
assert.equal(canGoBack(lone, '/equipment'), true)
const fromLone = navBack(lone, '/equipment')!
assert.deepEqual([fromLone.target.path, paths(fromLone.stack)], ['/', ['/']])
assert.equal(canGoBack([], '/'), false)
// after going back, visiting the page it came from is a normal visit (no duplicate, no skipped entries)
const afterBack = navVisit(navBack(nh, '/monitor')!.stack, '/workbench', { date: '2026-11-13' })
assert.deepEqual(paths(afterBack), ['/', '/satellites', '/workbench'])
// the history is capped
let longNav: NavEntry[] = []
for (let i = 0; i < 120; i++) longNav = navVisit(longNav, i % 2 ? '/satellites' : '/monitor')
assert.equal(longNav.length, MAX_HISTORY)
assert.equal(MAX_HISTORY, 50)
// context: only the fields a page uses are kept, and only while that page is on top
const live = { expandedSatelliteId: 'sat-b', selectedTaskId: 'B-2', workbenchScale: 'half' as const, monitorView: 'day' as const, monitorDate: '2026-11-13' }
assert.deepEqual(contextFor('/satellites', live), { expandedSatelliteId: 'sat-b', selectedTaskId: 'B-2' })
assert.deepEqual(contextFor('/workbench', live), { workbenchScale: 'half' })
assert.deepEqual(contextFor('/monitor', live), { monitorView: 'day', monitorDate: '2026-11-13' })
assert.deepEqual(contextFor('/', live), {})
let ctx = navVisit(navVisit([], '/'), '/satellites')
ctx = updateContext(ctx, '/satellites', live)
assert.deepEqual(ctx[1]!.context, { expandedSatelliteId: 'sat-b', selectedTaskId: 'B-2' })
assert.equal(updateContext(ctx, '/monitor', live), ctx, 'ignored when another page is on top')
assert.equal(updateContext(ctx, '/satellites', live), ctx, 'no change, same array')
ctx = navVisit(ctx, '/workbench', { date: '2026-11-12' })
ctx = updateContext(ctx, '/workbench', live)
assert.deepEqual(ctx[1]!.context, { expandedSatelliteId: 'sat-b', selectedTaskId: 'B-2' }, 'leaving a page keeps what it had')
const known = { satelliteIds: new Set(['sat-a', 'sat-b']), taskIds: new Set(['B-2']) }
assert.deepEqual(restorableContext(ctx[1]!.context, '/satellites', known), { expandedSatelliteId: 'sat-b', selectedTaskId: 'B-2' })
assert.deepEqual(restorableContext({ expandedSatelliteId: 'gone', selectedTaskId: 'Z-1' }, '/satellites', known), {}, 'removed satellites and tasks are not restored')
assert.deepEqual(restorableContext({ selectedTaskId: null, expandedSatelliteId: null }, '/satellites', known), { selectedTaskId: null, expandedSatelliteId: null })
assert.deepEqual(restorableContext({ workbenchScale: 'weird' as never }, '/workbench', known), {})
assert.deepEqual(restorableContext({ monitorView: 'day', monitorDate: 'tomorrow' }, '/monitor', known), { monitorView: 'day' })
// saved history is read defensively
assert.deepEqual(parseStack('nope'), [])
assert.deepEqual(parseStack([{ path: '/' }, null, { path: '/evil' }, 7, { path: '/monitor', query: { a: 1, b: 'x' }, context: 'bad' }]).map(e => [e.path, e.query, e.context]), [['/', {}, {}], ['/monitor', { b: 'x' }, {}]])
assert.equal(parseStack(Array.from({ length: 200 }, (_, i) => ({ path: i % 2 ? '/satellites' : '/monitor' }))).length, 50)
assert.equal(parseStack([{ path: '/monitor' }, { path: '/monitor' }]).length, 1)
assert.deepEqual(normalizeQuery({ date: '2026-11-12', satellite: ['sat-a', 'x'], n: 5 }), { date: '2026-11-12', satellite: 'sat-a' })
assert.equal(pageLabel('/workbench'), 'Manual Adjustment Workbench')
assert.equal(pageLabel('/zzz'), 'Overview')
// business edits are not history: the history API only sees pages
assert.deepEqual(paths(navVisit(navVisit([], '/satellites'), '/satellites')), ['/satellites'])

// ---- Dependency arrows ----
import { boardEdges, dayEdges, draftPath, monthEdges, routeArrow } from '../app/utils/arrows.ts'

const box = (left: number, top: number, w = 100, h = 40) => ({ left, top, right: left + w, bottom: top + h })
// target clearly to the right: right-middle -> left-middle, horizontal S-curve
let route = routeArrow(box(0, 0), box(200, 100))
assert.deepEqual([route.start, route.end], [{ x: 100, y: 20 }, { x: 200, y: 120 }])
assert.equal(route.d, 'M 100 20 C 150 20, 150 120, 200 120')
// a narrow gap still gets a minimum 20 px lead
assert.equal(routeArrow(box(0, 0), box(112, 0)).d, 'M 100 20 C 120 20, 92 20, 112 20')
// directly below / above: bottom-middle -> top-middle, and the reverse
route = routeArrow(box(0, 0), box(10, 100))
assert.deepEqual([route.start, route.end], [{ x: 50, y: 40 }, { x: 60, y: 100 }])
route = routeArrow(box(0, 100), box(10, 0))
assert.deepEqual([route.start, route.end], [{ x: 50, y: 100 }, { x: 60, y: 40 }])
// overlapping both ways: a loop that leaves and enters on the right
route = routeArrow(box(0, 0), box(20, 10))
assert.deepEqual([route.start, route.end], [{ x: 100, y: 20 }, { x: 120, y: 30 }])
assert.match(route.d, /C 140 20, 160 30, 120 30$/)
// dependent to the LEFT of its prerequisite (a misordered plan) still routes without NaN
assert.ok(!/NaN/.test(routeArrow(box(300, 0), box(0, 0)).d))
assert.equal(draftPath(box(0, 0), { x: 50.4, y: 70.6 }), 'M 100 20 L 50 71')

// board edges: only this satellite, only saved configurations, only existing tasks
let ar = mk([['a', 1], ['b', 1], ['c', 1]])
ar = createTask(ar, { satelliteId: 'sat-b', name: 'other', plannedHours: 9 }).state
ar = configure(configure(configure(ar, 'A-1', []), 'A-2', ['A-1']), 'A-3', ['A-1', 'A-2'])
assert.deepEqual(boardEdges(ar.tasks, 'sat-a').map(e => e.key), ['A-1->A-2', 'A-1->A-3', 'A-2->A-3'])
assert.deepEqual(boardEdges(ar.tasks, 'sat-b'), [])
assert.deepEqual(boardEdges(ar.tasks, 'sat-a').find(e => e.key === 'A-2->A-3'), { key: 'A-2->A-3', from: 'A-2', to: 'A-3', predecessor: 'A-2', task: 'A-3' })
const unsaved = { ...ar, tasks: ar.tasks.map(t => t.id === 'A-3' ? { ...t, relationsConfigured: false } : t) }
assert.deepEqual(boardEdges(unsaved.tasks, 'sat-a').map(e => e.key), ['A-1->A-2', 'A-1->A-3', 'A-2->A-3'], 'the arrows follow the prerequisites a task has, saved or not')
assert.deepEqual(boardEdges(ar.tasks.filter(t => t.id !== 'A-1'), 'sat-a').map(e => e.key), ['A-2->A-3'], 'a missing prerequisite is skipped')
// removing one link keeps the other prerequisites and the schedule
let sched = completeArrangement(ar, 'sat-a', TODAY, cal).state
const beforeSegs = JSON.stringify(get(sched, 'A-3').segments)
const removed = updateRelations(sched, 'A-3', ['A-2'])
assert.deepEqual(get(removed, 'A-3').predecessors, ['A-2'])
assert.equal(JSON.stringify(get(removed, 'A-3').segments), beforeSegs, 'the time allocation is kept')
assert.deepEqual(boardEdges(removed.tasks, 'sat-a').map(e => e.key), ['A-1->A-2', 'A-2->A-3'])
// creating a link by dragging: cycles, self links and other satellites are refused
throws(() => updateRelations(removed, 'A-1', ['A-3']), /cycle/)
throws(() => updateRelations(removed, 'A-1', ['A-1']), /same satellite/)
throws(() => updateRelations(removed, 'A-1', ['B-1']), /same satellite/)

// month edges: dependency from the prerequisite's last day to the dependent's first day; dashed between days of one task
let mo = mk([['long', 3], ['next', 1], ['solo', 1]])
mo = configure(configure(configure(mo, 'A-1', []), 'A-2', ['A-1']), 'A-3', [])
mo = publishPlan(completeArrangement(mo, 'sat-a', TODAY, cal).state)
const me2 = monthEdges(mo.monitorPlan!)
assert.deepEqual(me2.filter(e => e.dashed).map(e => [e.from, e.to]), [['A-1:2026-11-12', 'A-1:2026-11-13'], ['A-1:2026-11-13', 'A-1:2026-11-16']])
const dep = me2.filter(e => !e.dashed)
assert.equal(dep.length, 1)
assert.deepEqual([dep[0]!.from, dep[0]!.to, dep[0]!.predecessor, dep[0]!.task], ['A-1:2026-11-16', 'A-2:2026-11-18', 'A-1', 'A-2'])
assert.equal(monthEdges({ ...mo.monitorPlan!, tasks: mo.monitorPlan!.tasks.map(t => ({ ...t, status: 'cancelled' as const })) }).length, 0, 'cancelled tasks have no arrows')
assert.equal(monthEdges({ ...mo.monitorPlan!, tasks: mo.monitorPlan!.tasks.filter(t => t.id !== 'A-1') }).length, 0, 'a prerequisite that is not shown draws nothing')
// day edges: both ends on the day are joined; a neighbour on another day gives an open stub (in from the left, out to the right)
let dy = configure(configure(mk([['p', 1], ['q', 1]]), 'A-1', []), 'A-2', ['A-1'])
dy = completeArrangement(dy, 'sat-a', TODAY, cal).state
dy = publishPlan(setTaskSchedule(setTaskSchedule(dy, 'A-1', { equipment: 'Device A', startSlot: at(TODAY, 9), durationSlots: 6 }, cal), 'A-2', { equipment: 'Device A', startSlot: at(TODAY, 13), durationSlots: 6 }, cal))
assert.deepEqual(dayEdges(dy.monitorPlan!, TODAY), [{ key: 'A-1->A-2', from: `A-1:${TODAY}`, to: `A-2:${TODAY}`, predecessor: 'A-1', task: 'A-2' }])
assert.deepEqual(dayEdges(dy.monitorPlan!, '2026-11-13'), [])
assert.deepEqual(dayEdges(mo.monitorPlan!, '2026-11-12'), [{ key: 'out:A-1->A-2', from: 'A-1:2026-11-12', to: '', predecessor: 'A-1', task: 'A-2', open: 'out' }], 'a dependent on a later day gives an out stub')
assert.deepEqual(dayEdges(mo.monitorPlan!, '2026-11-18'), [{ key: 'in:A-1->A-2', from: '', to: 'A-2:2026-11-18', predecessor: 'A-1', task: 'A-2', open: 'in' }], 'a prerequisite on an earlier day gives an in stub')

// task IDs in a sentence are shown as names
const named = [{ id: 'A-1', name: 'Thermal vacuum' }, { id: 'A-10', name: 'Vibration' }, { id: 'd34156c1-9178-437c-843c-10af9796c2ec', name: '测试任务1' }]
assert.equal(nameTasksIn('A-1 starts before A-10 has finished.', named), 'Thermal vacuum starts before Vibration has finished.')
assert.equal(nameTasksIn('Prerequisite d34156c1 and d34156c1-9178-437c-843c-10af9796c2ec, then A-1.', named), 'Prerequisite 测试任务1 and 测试任务1, then Thermal vacuum.')
assert.equal(nameTasksIn('Task Z-9 does not exist; XA-1 stays', named), 'Task Z-9 does not exist; XA-1 stays', 'unknown IDs and look-alikes are left alone')
assert.equal(taskNameOf(named, 'A-10'), 'Vibration')
assert.equal(taskNameOf(named, 'nope'), 'nope')

// live status stream: parsing, applying, the log's line
assert.deepEqual(parseLive('{}'), {})
assert.deepEqual(parseLive('not json'), {})
assert.deepEqual(parseLive('[1]'), {})
assert.deepEqual(Object.keys(parseLive('{"t1":{"taskState":"RUNNING"},"t2":5}')), ['t1'])
const liveTasks = [{ ...mk([['a', 1]]).tasks[0]!, id: 'T1', status: 'pending_dispatch' as const }, { ...mk([['b', 1]]).tasks[0]!, id: 'T2', status: 'running' as const }]
const applied = applyLiveStatuses(liveTasks, { T1: { taskState: 'RUNNING' }, T2: { taskState: 'RUNNING' }, T9: { taskState: 'COMPLETED' } })
assert.equal(applied.changed, true)
assert.deepEqual(applied.tasks.map(t => t.status), ['running', 'running'])
assert.equal(applyLiveStatuses(liveTasks, { T1: { taskState: 'PendingDispatch' } }).changed, false, 'a "pending" state leaves a waiting task alone')
assert.equal(applyLiveStatuses([liveTasks[0]!, { ...liveTasks[1]!, arranged: true }], { T2: { taskState: 'PendingDispatch' } }).tasks[1]!.status, 'pending_dispatch', 'the backend still lists the task as waiting: it is not running')
assert.equal(applyLiveStatuses(liveTasks, { T2: { taskState: 'COMPLETED' } }).tasks[1]!.status, 'succeeded')
assert.equal(applyLiveStatuses(liveTasks, { T2: { taskState: 'PAUSED' } }).tasks[1]!.status, 'interrupted')
assert.equal(isCompleted({ status: 'succeeded' }), true)
assert.equal(isCompleted({ status: 'running' }), false)
assert.equal(liveLine({ currentEvent: { name: 'Power on' }, lastEvent: { name: 'Boot', executionResult: 'ok' } }), 'Power on')
assert.equal(liveLine({ lastEvent: { name: 'Boot', executionResult: 'ok' } }), 'Boot · ok')
assert.equal(liveLine(undefined), '')
const nm = (id: string) => ({ id, name: `Task ${id}`, satellite: 'Sat' })
assert.deepEqual(diffLive({}, { a: { taskState: 'RUNNING' } }, nm).map(l => l.kind), ['started'])
assert.deepEqual(diffLive({}, { a: { taskState: 'PendingDispatch' } }, nm), [], 'a task seen for the first time that has not started is not news')
assert.deepEqual(diffLive({}, { a: { taskState: 'COMPLETED' } }, nm), [], 'nor one that was already finished')
assert.deepEqual(diffLive({ a: { taskState: 'RUNNING' } }, { a: { taskState: 'PAUSED' } }, nm).map(l => [l.level, l.kind]), [['warning', 'paused']])
assert.deepEqual(diffLive({ a: { taskState: 'PAUSED' } }, { a: { taskState: 'RUNNING' } }, nm).map(l => l.kind), ['resumed'])
assert.deepEqual(diffLive({ a: { taskState: 'RUNNING' } }, { a: { taskState: 'COMPLETED' } }, nm).map(l => l.kind), ['completed'])
const stepLines = diffLive({ a: { taskState: 'RUNNING', currentEvent: { name: 'S1' } } }, { a: { taskState: 'RUNNING', currentEvent: { name: 'S2' }, lastEvent: { name: 'S1', executionStatus: true, executionResult: 'ok', endTime: '2026-11-19T23:45:22.123' } } }, nm)
assert.deepEqual(stepLines.map(l => [l.kind, l.step, l.result, l.at]), [['step-started', 'S2', undefined, undefined], ['step-done', 'S1', 'ok', '2026-11-19 23:45:22']])
assert.equal(stepLines[0]!.task.satellite, 'Sat')
assert.equal(diffLive({}, { a: { taskState: 'RUNNING', lastEvent: { name: 'S1', executionStatus: false, executionResult: 'bad' } } }, nm).find(l => l.level === 'error')?.kind, 'step-failed')
assert.deepEqual(diffLive({ a: { taskState: 'RUNNING', currentEvent: { name: 'S1' } } }, { a: { taskState: 'RUNNING', currentEvent: { name: 'S1' } } }, nm), [], 'nothing changed, nothing logged')
assert.equal(eventTime('2026-11-19T23:45:22'), '2026-11-19 23:45:22')
assert.equal(eventTime('not a time'), undefined)
const liveFb = feedbackFromLive({ lastEvent: { name: 'Boot', executionStatus: true, executionResult: 'ok', endTime: '2026-11-19T23:45:22' }, currentEvent: { name: 'Power on' } }, 't')!
assert.deepEqual(liveFb.stages.map(s => [s.name, s.status, s.detail, s.finishedAt]), [['Boot', 'succeeded', 'ok', '2026-11-19 23:45:22'], ['Power on', 'running', '', null]])
assert.equal(feedbackFromLive({ taskState: 'RUNNING' }, 't'), null, 'no events, no stage report')
const withFeedback = applyLiveStatuses(liveTasks, { T1: { taskState: 'RUNNING', currentEvent: { name: 'S1' } } }, 't')
assert.deepEqual(withFeedback.tasks[0]!.feedback?.stages.map(s => s.name), ['S1'])
assert.equal(applyLiveStatuses(withFeedback.tasks, { T1: { taskState: 'RUNNING', currentEvent: { name: 'S1' } } }, 't2').changed, false, 'the same stages are not written again')
assert.equal(isActive({ status: 'running' }), true)
assert.equal(isActive({ status: 'succeeded' }), false)
assert.deepEqual(stepsOf({ feedback: null }, { lastEvent: { name: 'Boot', executionStatus: true }, currentEvent: { name: 'Power on' } }), [{ name: 'Boot', status: 'succeeded' }, { name: 'Power on', status: 'running' }])
assert.deepEqual(stepsOf({ feedback: null }, { lastEvent: { name: 'Boot', executionStatus: false } }), [{ name: 'Boot', status: 'failed' }])
assert.deepEqual(stepsOf({ feedback: null }, undefined), [])
assert.deepEqual(stepsOf({ feedback: { source: 's', receivedAt: null, taskStatus: null, stages: [{ id: '1', name: 'P1', status: 'succeeded', detail: '', startedAt: null, finishedAt: null }, { id: '2', name: 'P2', status: 'not_started', detail: '', startedAt: null, finishedAt: null }] } }, undefined), [{ name: 'P1', status: 'succeeded' }, { name: 'P2', status: 'not_started' }], 'the downstream report wins and keeps the waiting steps')

// ---- API wire format ----
import { isoToSlot, segmentsFromDto, slotToIso, taskToDto } from '../app/utils/planning/apiMapping.ts'

assert.equal(slotToIso(at('2026-11-12', 9)), '2026-11-12T09:00:00+08:00')
assert.equal(slotToIso(at('2026-11-12', 9, 30)), '2026-11-12T09:30:00+08:00')
assert.equal(isoToSlot('2026-11-12T09:00:00+08:00'), at('2026-11-12', 9))
assert.equal(isoToSlot('2026-11-12T01:00:00Z'), at('2026-11-12', 9), 'any UTC offset is converted to plant time')
assert.equal(isoToSlot('2026-11-12T09:00+08:00'), at('2026-11-12', 9), 'seconds are optional')
assert.equal(isoToSlot('2026-11-11T19:30:00-05:00'), at('2026-11-12', 8, 30))
for (const t of [0, at('2026-11-12', 23, 30), at('2027-02-28', 0), at('2026-12-31', 12)]) assert.equal(isoToSlot(slotToIso(t)), t, 'round trip')
for (const bad of ['2026-11-12', '2026-11-12T09:00:00', '2026-11-12 09:00:00+08:00', 'yesterday', '2026-02-30T09:00:00+08:00', '2026-11-12T24:00:00+08:00', 7, null]) throws(() => isoToSlot(bad), /ISO 8601|valid date/)
for (const bad of ['2026-11-12T09:15:00+08:00', '2026-11-12T09:00:30+08:00', '2026-11-12T09:00:00.5+08:00']) throws(() => isoToSlot(bad), /30-minute boundary/)
assert.deepEqual(segmentsFromDto([{ start: '2026-11-12T09:00:00+08:00', end: '2026-11-12T18:00:00+08:00' }, { start: '2026-11-13T09:00:00+08:00', end: '2026-11-13T12:00:00+08:00' }]), [{ start: at('2026-11-12', 9), end: at('2026-11-12', 18) }, { start: at('2026-11-13', 9), end: at('2026-11-13', 12) }])
throws(() => segmentsFromDto([]), /non-empty/)
throws(() => segmentsFromDto('x'), /non-empty/)
throws(() => segmentsFromDto([null]), /object/)
throws(() => segmentsFromDto([{ start: '2026-11-12T18:00:00+08:00', end: '2026-11-12T09:00:00+08:00' }]), /end after it starts/)
throws(() => segmentsFromDto([{ start: '2026-11-12T09:00:00+08:00', end: '2026-11-12T10:00:00+08:00' }, { start: '2026-11-12T13:00:00+08:00', end: '2026-11-12T14:00:00+08:00' }]), /one continuous segment per day/)
const dto = taskToDto(get(me, 'A-3'), 4)
assert.deepEqual([dto.id, dto.version, dto.plannedWorkHours, dto.scheduledWorkHours, dto.start, dto.end, dto.segments.length], ['A-3', 4, 9, 9, '2026-11-16T09:00:00+08:00', '2026-11-16T18:00:00+08:00', 1])
const dtoUnscheduled = taskToDto(createTask(initialState(), { satelliteId: 'sat-a', name: 'x', plannedHours: 90 }).task, 1)
assert.deepEqual([dtoUnscheduled.plannedWorkHours, dtoUnscheduled.scheduledWorkHours, dtoUnscheduled.start, dtoUnscheduled.segments], [90, 90, null, []])
assert.equal(Object.keys(dto).some(k => /slot/i.test(k)), false, 'no internal slot fields leak into the API')
dto.segments.push({ start: 'x', end: 'y' })
assert.equal(get(me, 'A-3').segments.length, 1, 'the DTO is a copy')

// ---- Waterfall layout, zoom and free positions ----
import { applyLiveStatuses, correctLive, diffLive, eventTime, feedbackFromLive, isActive, isCompleted, liveLine, parseLive, PROGRESS_WINDOW_MS, stepsOf } from '../app/utils/planning/live.ts'
import { nameTasksIn, taskNameOf } from '../app/utils/taskNames.ts'
import { centeredScrollLeft, BLOCK_SIZE, HEIGHT_ZOOM, clampHeightZoom, COLUMN_SCALE, MIN_COLUMN, ZOOM, clampColumnScale, keepInside, clampZoom, columnGeometry, densityFor, dragEdge, dragFactor, dropPosition, layoutLane, locateColumn, uniformColumns, wheelFactor, zoomedScrollLeft } from '../app/utils/layout.ts'
import { shortId } from '../app/utils/ids.ts'
import { ACCENTS, DEFAULT_ACCENT, DEFAULT_THEME, THEMES, isAccentName, isThemeName, themeColors } from '../app/utils/themes.ts'
import { setBoardPosition, setChartWidth, setColumnScales, setMonitorPosition } from '../app/utils/planning/positions.ts'

// zoom limits and density
assert.deepEqual([clampZoom(10), clampZoom(5000), clampZoom(176.4), clampZoom(Number.NaN)], [56, 320, 176, 176])
assert.deepEqual([56, 95, 96, 139, 140, 320].map(densityFor), ['mini', 'mini', 'compact', 'compact', 'full', 'full'])
assert.deepEqual(BLOCK_SIZE, { w: 164, h: 108 }, 'one fixed block size')
// auto layout: stacked per date in the given order, columns follow the date
const D0 = dayIndex('2026-11-09')
let lane = layoutLane([{ id: 'a', day: D0 }, { id: 'b', day: D0 }, { id: 'c', day: D0 + 2 }], uniformColumns(D0, 30, 176))
assert.deepEqual(lane.placed.map(p => [p.id, p.x, p.y, p.w, p.h, p.free]), [['a', 6, 8, 164, 108, false], ['b', 6, 124, 164, 108, false], ['c', 358, 8, 164, 108, false]])
assert.equal(lane.height, 124 + 108 + 8, 'the lane grows to fit the lowest block')
assert.equal(layoutLane([], uniformColumns(D0, 30, 176)).height, 176, 'an empty lane keeps its minimum height')
assert.equal(layoutLane([{ id: 'a', day: D0 }], uniformColumns(D0, 30, 176)).height, 176, 'and shrinks back when blocks move up')
// zooming changes the columns, never a block: the same size and text at any column width
for (const z of [56, 96, 140, 176, 240, 320]) {
  const p = layoutLane([{ id: 'a', day: D0 + 1 }], uniformColumns(D0, 30, z)).placed[0]!
  assert.deepEqual([p.w, p.h], [164, 108], `zoom ${z}: the block is still 164 x 108`)
  assert.equal(p.x, z + 6, 'it starts under its own date')
}
// a free position is honoured exactly (blocks may overlap), only while its date still matches
const free = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.5, y: 300 } }, { id: 'b', day: D0 + 1, pos: { dayFrac: D0 + 1.5, y: 300 } }], uniformColumns(D0, 30, 176))
assert.deepEqual(free.placed.map(p => [p.x, p.y, p.free]), [[182, 300, true], [182, 300, true]])
assert.equal(free.height, 300 + 108 + 8)
const stale = layoutLane([{ id: 'a', day: D0 + 3, pos: { dayFrac: D0 + 1.5, y: 300 } }], uniformColumns(D0, 30, 176))
assert.deepEqual([stale.placed[0]!.free, stale.placed[0]!.y], [false, 8], 'a position for another date is ignored')
const centred = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.5, y: 8 } }], uniformColumns(D0, 30, 176)).placed[0]!
assert.equal(centred.x, layoutLane([{ id: 'a', day: D0 + 1 }], uniformColumns(D0, 30, 176)).placed[0]!.x, 'the default slot is the centred free position')
assert.equal(layoutLane([{ id: 'a', day: D0, pos: { dayFrac: Number.NaN, y: 1 } }], uniformColumns(D0, 30, 176)).placed[0]!.free, false)

// The height is one value for every chart: block height, spacing and saved heights (kept at the designed height), within limits
assert.equal(HEIGHT_ZOOM.initial, 1, 'no scaling at the designed height, so saved heights keep their meaning')
assert.equal(clampHeightZoom(0.1), HEIGHT_ZOOM.min); assert.equal(clampHeightZoom(9), HEIGHT_ZOOM.max); assert.equal(clampHeightZoom(Number.NaN), 1); assert.equal(clampHeightZoom(1.234), 1.23)
// The height changes the lane only: blocks, the gaps between them and saved positions stay as they are
const tall = layoutLane([{ id: 'a', day: D0 }, { id: 'b', day: D0 }], uniformColumns(D0, 30, 176), 176, 2)
const normal = layoutLane([{ id: 'a', day: D0 }, { id: 'b', day: D0 }], uniformColumns(D0, 30, 176), 176, 1)
assert.deepEqual(tall.placed, normal.placed, 'block sizes and places do not depend on the height')
assert.equal(normal.height, 240, 'two stacked blocks need 8 + 108 + 8 + 108 + 8'); assert.equal(tall.height, 352, 'a double-height lane (2 x 176) is taller than they need')
assert.equal(layoutLane([{ id: 'a', day: D0 }], uniformColumns(D0, 30, 176), 176, 0.5).height, 124, 'a short lane still holds the lowest block (8 + 108 + 8)')
assert.equal(layoutLane([], uniformColumns(D0, 30, 176), 176, 0.5).height, 88)
const keepY = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.5, y: 100 } }], uniformColumns(D0, 30, 176), 176, 1.5).placed[0]!
assert.equal(keepY.y, 100, 'a saved height is shown as saved, whatever the lane height')
// Dropping: the height is where it was released, and the block cannot sink below its lane
const col = uniformColumns(D0, 30, 176)
assert.equal(dropPosition({ x: 500, y: 330 }, { left: 0, top: 0 }, { x: 10, y: 30 }, 100, col).y, 300, 'the height is where it was released')
assert.equal(dropPosition({ x: 500, y: 900 }, { left: 0, top: 0 }, { x: 10, y: 30 }, 100, col, { maxY: 200 }).y, 200, 'a block dropped below the lane stays inside it')
assert.equal(dropPosition({ x: 500, y: -50 }, { left: 0, top: 0 }, { x: 10, y: 30 }, 100, col).y, 0, 'and above it')
assert.equal(dropPosition({ x: 99999, y: 10 }, { left: 0, top: 0 }, { x: 0, y: 0 }, 100, col).day, D0 + 29, 'past the last date it lands on the last date')
// Keeping a carried box inside a region
const region = { left: 100, top: 50, right: 500, bottom: 300 }
assert.deepEqual(keepInside(0, 0, 80, 60, region), { x: 100, y: 50 }, 'pushed back from the top-left')
assert.deepEqual(keepInside(900, 900, 80, 60, region), { x: 420, y: 240 }, 'pushed back from the bottom-right')
assert.deepEqual(keepInside(200, 100, 80, 60, region), { x: 200, y: 100 }, 'left alone when inside')
assert.deepEqual(keepInside(0, 0, 900, 900, region), { x: 100, y: 50 }, 'a box larger than the region sticks to its top-left')
// the free position keeps its place across zoom levels (it is stored in days, not pixels)
const zin = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.25, y: 40 } }], uniformColumns(D0, 30, 300)).placed[0]!
const zout = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.25, y: 40 } }], uniformColumns(D0, 30, 100)).placed[0]!
assert.equal((zin.x + zin.w / 2) / 300, (zout.x + zout.w / 2) / 100)
// dropping: the block's centre decides the date, the position is where it was released
let drop = dropPosition({ x: 500, y: 250 }, { left: 100, top: 50 }, { x: 80, y: 30 }, 164, uniformColumns(D0, 30, 176))
assert.deepEqual(drop, { day: D0 + 2, dayFrac: D0 + 2.284, y: 170 })
drop = dropPosition({ x: 0, y: 0 }, { left: 100, top: 50 }, { x: 0, y: 0 }, 164, uniformColumns(D0, 30, 176))
assert.deepEqual([drop.day, drop.y], [D0, 0], 'clamped to the first day and to the top')
drop = dropPosition({ x: 99999, y: 10 }, { left: 0, top: 0 }, { x: 0, y: 0 }, 164, uniformColumns(D0, 30, 176))
assert.equal(drop.day, D0 + 29, 'clamped to the last day')
const back = layoutLane([{ id: 'a', day: drop.day, pos: { dayFrac: drop.dayFrac, y: drop.y } }], uniformColumns(D0, 30, 176)).placed[0]!
assert.equal(back.free, true, 'a dropped position is always valid for its own date')
// zoom gestures
assert.ok(wheelFactor(-100) > 1 && wheelFactor(100) < 1)
assert.equal(wheelFactor(-100000), 2)
assert.equal(wheelFactor(100000), 0.5)
assert.equal(wheelFactor(0), 1)
assert.ok(dragFactor(80) > 1 && dragFactor(-80) < 1 && dragFactor(0) === 1)
// zooming keeps the point under the pointer fixed
for (const [scroll, ptr, label] of [[400, 300, 0], [1000, 120, 128], [0, 500, 128]] as const) {
  const oldSize = 176, newSize = 88
  const before = (scroll + ptr - label) / oldSize
  const after = (zoomedScrollLeft(scroll, ptr, label, oldSize, newSize) + ptr - label) / newSize
  assert.ok(Math.abs(before - after) < 1e-9 || zoomedScrollLeft(scroll, ptr, label, oldSize, newSize) === 0, `anchor holds (${scroll},${ptr},${label})`)
}
assert.equal(zoomedScrollLeft(0, 10, 0, 100, 50), 0, 'never scrolls to a negative position')
assert.equal(ZOOM.min < ZOOM.initial && ZOOM.initial < ZOOM.max, true)
// positions are saved in the state, validated, removable, and never touch schedules
let pos = createTask(initialState(), { satelliteId: 'sat-a', name: 'p', plannedHours: 9 }).state
const withPos = setBoardPosition(pos, 'A-1', { dayFrac: D0 + 1.23456, y: 120.7 })
assert.deepEqual(withPos.layout.board['A-1'], { dayFrac: D0 + 1.235, y: 121 })
assert.deepEqual(pos.layout.board, {}, 'input is not mutated')
assert.deepEqual(setBoardPosition(withPos, 'A-1', { dayFrac: D0, y: -50 }).layout.board['A-1'], { dayFrac: D0, y: 0 }, 'never above the lane')
assert.deepEqual(setBoardPosition(withPos, 'A-1', null).layout.board, {})
assert.equal(setBoardPosition(pos, 'A-1', null), pos, 'forgetting a missing position changes nothing')
throws(() => setBoardPosition(pos, 'Z-9', { dayFrac: 1, y: 1 }), /does not exist/)
throws(() => setBoardPosition(pos, 'A-1', { dayFrac: Number.NaN, y: 1 }), /finite/)
assert.equal(JSON.stringify(withPos.tasks), JSON.stringify(pos.tasks), 'a position never changes a task')
const mp = setMonitorPosition(pos, 'A-1:2026-11-12', 90.4)
assert.deepEqual(mp.layout.monitor, { 'A-1:2026-11-12': { y: 90 } })
assert.deepEqual(setMonitorPosition(pos, 'A-1:2026-11-12', 90.4, 20400.3456).layout.monitor['A-1:2026-11-12'], { y: 90, dayFrac: 20400.346 }, 'a card also remembers where across the lane it was dropped')
assert.deepEqual(setMonitorPosition(mp, 'A-1:2026-11-12', null).layout.monitor, {})
throws(() => setMonitorPosition(pos, 'Z-9:2026-11-12', 1), /does not exist/)
throws(() => setMonitorPosition(pos, 'A-1:2026-11-12', Number.POSITIVE_INFINITY), /finite/)

// ---- Per-column widths (the border handle) ----
// geometry: widths are the shared width times each column's own scale
let cg = columnGeometry(D0, 4, 100, i => [1, 2, 0.5, 1][i]!)
assert.deepEqual([cg.widths, cg.lefts, cg.total], [[100, 200, 50, 100], [0, 100, 300, 350], 450])
assert.deepEqual(columnGeometry(D0, 3, 100).widths, [100, 100, 100], 'untouched columns share the zoom')
assert.equal(columnGeometry(D0, 2, 100, () => 0.01).widths[0], MIN_COLUMN, 'never narrower than the minimum')
assert.equal(columnGeometry(D0, 1, 100, () => 99).widths[0], 800, 'scales are capped')
// charts with narrow day columns (the Gantt) choose their own minimum, so their normal width is not inflated
assert.deepEqual(columnGeometry(D0, 3, 28, () => 1, 6).widths, [28, 28, 28])
assert.deepEqual(columnGeometry(D0, 2, 28, i => [0.1, 2][i]!, 6).widths, [6, 56])
assert.equal(dragEdge(28, -100, 6), 6); assert.equal(dragEdge(28, 100, 6), 128)
assert.deepEqual([clampColumnScale(0), clampColumnScale(99), clampColumnScale(1.23456), clampColumnScale(Number.NaN)], [COLUMN_SCALE.min, COLUMN_SCALE.max, 1.235, 1])
assert.equal(columnGeometry(D0, 0, 100).total, 0)
// a global zoom scales every column in proportion, so the layout keeps its shape
const g1 = columnGeometry(D0, 4, 100, i => [1, 2, 0.5, 1][i]!)
const g2 = columnGeometry(D0, 4, 200, i => [1, 2, 0.5, 1][i]!)
assert.deepEqual(g2.widths, g1.widths.map(w => w * 2))
// locating a column from an x position
assert.deepEqual(locateColumn(0, cg), { index: 0, fraction: 0 })
assert.deepEqual(locateColumn(99, cg).index, 0)
assert.deepEqual(locateColumn(100, cg), { index: 1, fraction: 0 })
assert.deepEqual(locateColumn(200, cg), { index: 1, fraction: 0.5 })
assert.equal(locateColumn(325, cg).index, 2)
assert.deepEqual(locateColumn(-50, cg), { index: 0, fraction: 0 })
assert.deepEqual(locateColumn(99999, cg), { index: 3, fraction: 0.999 })
// dragging the border of a column changes that column only; its neighbour keeps its width
assert.equal(dragEdge(100, 30), 130); assert.equal(dragEdge(100, -30), 70)
assert.equal(dragEdge(100, -1000), MIN_COLUMN, 'never below the minimum'); assert.equal(dragEdge(100, 1000), 1100, 'and it may grow freely')
assert.equal(dragEdge(100, 0.4), 100); assert.equal(dragEdge(100, 12.6), 113, 'whole pixels')
const beforeDrag = columnGeometry(D0, 3, 100, () => 1)
const afterDrag = columnGeometry(D0, 3, 100, i => i === 1 ? dragEdge(100, 60) / 100 : 1)
assert.deepEqual(afterDrag.widths, [100, 160, 100], 'Tue is wider; Mon and Wed are exactly as before')
assert.equal(afterDrag.total, beforeDrag.total + 60, 'the chart simply gets wider')
// blocks keep their size in any column; they start under their own date and stack per column
const uneven = columnGeometry(D0, 3, 176, i => [1, 0.4, 2][i]!)           // 176, 70, 352
const ul = layoutLane([{ id: 'a', day: D0 }, { id: 'b', day: D0 + 1 }, { id: 'c', day: D0 + 2 }, { id: 'd', day: D0 + 2 }], uneven)
assert.deepEqual(ul.placed.map(p => [p.id, p.x, p.w, p.h]), [['a', 6, 164, 108], ['b', 182, 164, 108], ['c', 252, 164, 108], ['d', 252, 164, 108]], 'a 70 px column gets the same block as a 352 px one')
assert.equal(ul.placed[3]!.y, 8 + 108 + 8, 'the second block of a column stacks under the first')
const unevenFree = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.5, y: 20 } }], uneven).placed[0]!
assert.equal(unevenFree.x + unevenFree.w / 2, 176 + 35, 'a free block keeps its place across the column, wherever the column is')
assert.deepEqual(layoutLane([{ id: 'z', day: D0 + 9 }], uneven).placed, [], 'a block for a date outside the columns is not drawn')
// a block keeps the same relative place in its column when the column is resized
const wide = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.25, y: 0 } }], columnGeometry(D0, 3, 176, i => [1, 2, 1][i]!)).placed[0]!
const narrow = layoutLane([{ id: 'a', day: D0 + 1, pos: { dayFrac: D0 + 1.25, y: 0 } }], columnGeometry(D0, 3, 176, i => [1, 1, 1][i]!)).placed[0]!
assert.equal((wide.x + wide.w / 2 - 176) / 352, (narrow.x + narrow.w / 2 - 176) / 176)
// dropping on uneven columns
let dropU = dropPosition({ x: 250, y: 90 }, { left: 0, top: 0 }, { x: 40, y: 10 }, 80, uneven)    // centre at x=250 -> third column 4/352
assert.deepEqual([dropU.day, dropU.y], [D0 + 2, 80])
assert.ok(dropU.dayFrac > D0 + 2 && dropU.dayFrac < D0 + 2.2)
dropU = dropPosition({ x: 200, y: 0 }, { left: 0, top: 0 }, { x: 20, y: 0 }, 40, uneven)
assert.equal(dropU.day, D0 + 1, 'x=200 is inside the narrow second column')
// saved column scales
let cs = createTask(initialState(), { satelliteId: 'sat-a', name: 'c', plannedHours: 9 }).state
const scaled = setColumnScales(cs, 'gantt', { '2026-11-12': 1.5, '2026-11-13': 0.6 })
assert.deepEqual(scaled.layout.chartColumns, { gantt: { '2026-11-12': 1.5, '2026-11-13': 0.6 } })
assert.equal(cs.layout.chartColumns, undefined, 'input is not mutated')
assert.deepEqual(setColumnScales(scaled, 'gantt', { '2026-11-12': 1 }).layout.chartColumns, { gantt: { '2026-11-13': 0.6 } }, 'scale 1 removes the entry')
assert.deepEqual(setColumnScales(scaled, 'gantt', { '2026-11-13': null }).layout.chartColumns, { gantt: { '2026-11-12': 1.5 } })
assert.deepEqual(setColumnScales(setColumnScales(scaled, 'gantt', { '2026-11-13': null }), 'gantt', { '2026-11-12': null }).layout.chartColumns, {}, 'a chart with no scaled column leaves nothing behind')
assert.deepEqual(setColumnScales(cs, 'gantt', { '2026-11-12': 99 }).layout.chartColumns, { gantt: { '2026-11-12': 8 } }, 'clamped')
assert.deepEqual(setColumnScales(scaled, 'equipment:page', { '2026-11-12': 2 }).layout.chartColumns, { gantt: { '2026-11-12': 1.5, '2026-11-13': 0.6 }, 'equipment:page': { '2026-11-12': 2 } }, 'another chart keeps its own columns')
throws(() => setColumnScales(cs, 'gantt', { '2026-02-30': 2 }), /Invalid date/)
throws(() => setColumnScales(cs, 'gantt', { '2026-11-12': Number.NaN }), /finite/)
throws(() => setColumnScales(cs, '', { '2026-11-12': 2 }), /needs a name/)

// Themes: the accent is green, blue or yellow in both looks
assert.deepEqual([...ACCENTS], ['green', 'blue', 'yellow']); assert.equal(DEFAULT_ACCENT, 'green'); assert.equal(DEFAULT_THEME, 'tricolor')
assert.deepEqual(Object.keys(THEMES), ['tricolor', 'mono'])
assert.deepEqual(['green', 'blue', 'yellow', 'red', '', null, 3].map(isAccentName), [true, true, true, false, false, false, false])
assert.deepEqual(['tricolor', 'mono', 'dark', null].map(isThemeName), [true, true, false, false])
for (const accent of ACCENTS) {
  const colour = themeColors('tricolor', accent)
  assert.equal(colour.primary, accent, `Color: ${accent} is the primary color`)
  assert.deepEqual(new Set([colour.primary, colour.secondary, colour.tertiary]), new Set(ACCENTS), `Color: all three colors are in use (${accent})`)
  assert.deepEqual([colour.info, colour.success, colour.warning, colour.error, colour.neutral], ['sky', 'green', 'orange', 'red', 'slate'], 'status colors stay as they are')
  const mono = themeColors('mono', accent)
  assert.equal(mono.primary, accent, `Black & white: the accent still switches (${accent})`)
  assert.deepEqual(Object.entries(mono).filter(([role]) => role !== 'primary').map(([, value]) => value), Array(7).fill('neutral'), 'every other role is neutral')
}
assert.deepEqual(themeColors('tricolor', 'green'), { primary: 'green', secondary: 'blue', tertiary: 'yellow', info: 'sky', success: 'green', warning: 'orange', error: 'red', neutral: 'slate' })
assert.deepEqual([themeColors('tricolor', 'blue').secondary, themeColors('tricolor', 'blue').tertiary], ['yellow', 'green'])

// Long backend task IDs (UUIDs) are shown short; local IDs are shown as they are
assert.equal(shortId('d34156c1-9178-437c-843c-10af9796c2ec'), 'd34156c1')
assert.deepEqual(['A-1', 'T0001', 'C-12-R3', 'abcdefghijkl'].map(shortId), ['A-1', 'T0001', 'C-12-R3', 'abcdefghijkl'], 'up to 12 characters is left alone')
assert.equal(shortId('abcdefghijklm'), 'abcdefgh'); assert.equal(shortId(''), '')

// Scrolling a date to the middle of a chart: measured from rectangles, whatever the element's positioned ancestors are
// (the area starts at x=100 and is 400 wide; today's column is 3000 px to the right of its start, 150 wide)
assert.equal(centeredScrollLeft({ left: 100, scrollLeft: 0, clientWidth: 400 }, { left: 3100, width: 150 }), 2875, 'column centre 3175 minus half the area (200)')
assert.equal(centeredScrollLeft({ left: 100, scrollLeft: 0, clientWidth: 400 }, { left: 130, width: 150 }), 0, 'near the start it stops at 0, never negative')
assert.equal(centeredScrollLeft({ left: 100, scrollLeft: 1000, clientWidth: 400 }, { left: 600, width: 150 }), 1375, 'an area already scrolled: the column is at 500 from the area start + 1000')
assert.equal(centeredScrollLeft({ left: 100, scrollLeft: 2875, clientWidth: 400 }, { left: 225, width: 150 }), 2875, 'a column already centred stays put')
assert.equal(centeredScrollLeft({ left: 100, scrollLeft: 0, clientWidth: 400 }, { left: 3100, width: 150 }, 128), 2811, 'with a 128 px label column the column is centred in the other 272 px: 3000 - 128 - 136 + 75')
assert.equal(centeredScrollLeft({ left: 0, scrollLeft: 0, clientWidth: 400 }, { left: 3000, width: 100 }, 100), 2800, 'a 100 px label column: 3000 - 100 - 150 + 50')

// Each chart has its own width zoom: setting one leaves the others alone
const w1 = setChartWidth(cs, 'board:sat-a', 264)
assert.deepEqual(w1.layout.chartZoom, { 'board:sat-a': 264 })
assert.equal(cs.layout.chartZoom, undefined, 'input is not mutated')
assert.deepEqual(setChartWidth(w1, 'gantt', 100).layout.chartZoom, { 'board:sat-a': 264, gantt: 100 }, 'each chart keeps its own width')
assert.deepEqual(setChartWidth(w1, 'board:sat-a', ZOOM.initial).layout.chartZoom, {}, 'the default width removes the entry')
assert.equal(setChartWidth(cs, 'x', null), cs, 'resetting nothing changes nothing')
assert.equal(setChartWidth(cs, 'x', 9999).layout.chartZoom!.x, ZOOM.max, 'clamped'); assert.equal(setChartWidth(cs, 'x', 1).layout.chartZoom!.x, ZOOM.min)
throws(() => setChartWidth(cs, '', 100), /needs a name/)
throws(() => setChartWidth(cs, 'x', Number.NaN), /finite/)

// ---- Applying positions loaded from the backend ----
import { applyBackendPositions } from '../app/utils/planning/positions.ts'
let bp = createTask(createTask(initialState(), { satelliteId: 'sat-a', name: 'a', plannedHours: 9 }).state, { satelliteId: 'sat-a', name: 'b', plannedHours: 9 }).state
bp = setMonitorPosition(setMonitorPosition(setMonitorPosition(setBoardPosition(setBoardPosition(bp, 'A-1', { dayFrac: D0 + 0.5, y: 10 }), 'A-2', { dayFrac: D0 + 0.5, y: 20 }), 'A-1:2026-11-12', 11), 'A-1:2026-11-13', 12), 'A-1:2026-11-12:day', 99)
const loaded = applyBackendPositions(bp, { 'A-1': { dayFrac: D0 + 3.25, y: 77.6 } }, { 'A-1': 55.4 })
assert.deepEqual(loaded.layout.board['A-1'], { dayFrac: D0 + 3.25, y: 78 }, 'the backend position replaces the local one')
assert.deepEqual(loaded.layout.board['A-2'], { dayFrac: D0 + 0.5, y: 20 }, 'tasks that were not loaded are untouched')
assert.deepEqual(loaded.layout.monitor['A-1'], { y: 55 }, 'one monitor height per task, stored under the task id')
assert.equal('A-1:2026-11-12' in loaded.layout.monitor || 'A-1:2026-11-13' in loaded.layout.monitor, false, 'its per-day month heights are replaced')
assert.deepEqual(loaded.layout.monitor['A-1:2026-11-12:day'], { y: 99 }, 'day-view heights are not synced and stay')
assert.deepEqual(applyBackendPositions(loaded, { 'A-1': null }, { 'A-1': null }).layout, { ...loaded.layout, board: { 'A-2': { dayFrac: D0 + 0.5, y: 20 } }, monitor: { 'A-1:2026-11-12:day': { y: 99 } } }, 'null = the backend has none')
assert.deepEqual(applyBackendPositions(bp, { 'Z-9': { dayFrac: 1, y: 1 } }, { 'Z-9': 5 }).layout, bp.layout, 'unknown tasks are ignored')
assert.deepEqual(applyBackendPositions(bp, { 'A-1': { dayFrac: Number.NaN, y: 1 } }, {}).layout.board['A-1'], undefined, 'an unusable position counts as none')
assert.equal(applyBackendPositions(bp, {}, {}).layout.board['A-1']!.y, 10, 'nothing to apply, nothing changes')
assert.deepEqual(bp.layout.board['A-1'], { dayFrac: D0 + 0.5, y: 10 }, 'input is not mutated')
assert.doesNotThrow(() => applyBackendPositions(deepProxy0(bp), { 'A-1': { dayFrac: 1, y: 1 } }, { 'A-1': 1 }))
// a task-level monitor height is what the month view falls back to when a card has none of its own
const key = (id: string, date: string) => loaded.layout.monitor[`${id}:${date}`]?.y ?? loaded.layout.monitor[id]?.y
assert.deepEqual([key('A-1', '2026-11-12'), key('A-1', '2026-11-20'), key('A-2', '2026-11-12')], [55, 55, undefined])

// ---- Deleting a task ----
import { deleteTask, deleteTaskDay, segmentsOn } from '../app/utils/planning/tasks.ts'
let delState = mk([['keep', 1], ['gone', 1], ['dep', 1]])
delState = configure(configure(configure(delState, 'A-1', []), 'A-2', []), 'A-3', ['A-2'])
delState = setBoardPosition(setMonitorPosition(setBoardPosition(delState, 'A-2', { dayFrac: D0 + 1.5, y: 40 }), 'A-2:2026-11-12', 10), 'A-1', { dayFrac: D0 + 1.5, y: 40 })
assert.deepEqual(deleteTask(delState, 'A-1').tasks.map(t => t.id), ['A-2', 'A-3'])
const dele = deleteTask(delState, 'A-2')
assert.deepEqual(dele.tasks.map(t => t.id), ['A-1', 'A-3'], 'a prerequisite can be deleted too')
assert.deepEqual(get(dele, 'A-3').predecessors, [], 'its dependants stop waiting for it')
assert.deepEqual([Object.keys(dele.layout.board), Object.keys(dele.layout.monitor)], [['A-1'], []], 'its positions go with it')
assert.equal(delState.tasks.length, 3, 'input is not mutated')
throws(() => deleteTask(delState, 'Z-9'), /does not exist/)
for (const status of ['dispatched', 'running', 'interrupted', 'succeeded', 'failed', 'cancelled', 'ended'] as const) {
  assert.deepEqual(deleteTask({ ...delState, tasks: delState.tasks.map(t => t.id === 'A-1' ? { ...t, status } : t) }, 'A-1').tasks.map(t => t.id), ['A-2', 'A-3'], `${status} tasks can be deleted`)
}
const pubDel = publishPlan(completeArrangement(configure(mk([['p', 1], ['q', 1]]), 'A-1', []), 'sat-a', TODAY, cal).state)
assert.equal(pubDel.monitorPlan!.tasks.length, 2, 'the published plan lists every task')
assert.deepEqual(deleteTask(pubDel, 'A-1').monitorPlan!.tasks.map(t => t.id), ['A-2'], 'it also leaves the published plan')
assert.doesNotThrow(() => deleteTask(deepProxy0(delState), 'A-1'))
// one day of a multi-day task
const dayMulti = placeTask(configure(mk([['m', 1]]), 'A-1', []), 'A-1', 'Device D', at('2026-11-16', 20), cal)
const dayTask = get(dayMulti, 'A-1')
const days = [...new Set(dayTask.segments.map(seg => dateOf(dayOfSlot(seg.start))))]
assert.ok(days.length > 1, 'the fixture spans several days')
assert.equal(segmentsOn(dayTask, days[1]!) > 0, true)
const trimmed = deleteTaskDay(dayMulti, 'A-1', days[1]!)
assert.deepEqual(get(trimmed, 'A-1').segments.map(seg => dateOf(dayOfSlot(seg.start))), days.filter(d => d !== days[1]), 'only that day goes')
throws(() => deleteTaskDay(dayMulti, 'A-1', '2030-01-01'), /no time on/)
assert.equal(deleteTaskDay(placeTask(configure(mk([['s', 1]]), 'A-1', []), 'A-1', 'Device D', at('2026-11-16', 9), cal), 'A-1', '2026-11-16').tasks.length, 0, 'a one-day task goes entirely')

// ---- The stream lists every step ----
import { windowAround } from '../app/utils/planning/live.ts'
const evs = Array.from({ length: 40 }, (_, i) => i < 15 ? { name: `p${i + 1}`, endTime: '2026-11-19T10:00:00', executionStatus: true, executionResult: 'ok' } : { name: `p${i + 1}` })
const parsedLive = parseLive(JSON.stringify({ T: { taskState: 'RUNNING', total: 40, events: evs }, W: { taskState: 'PendingDispatch', total: 0, events: null } }))
const allSteps = stepsOf({ feedback: null }, parsedLive.T)
assert.equal(allSteps.length, 40)
assert.deepEqual([allSteps[14]!.status, allSteps[15]!.status, allSteps[16]!.status], ['succeeded', 'running', 'not_started'], 'the first step without a result is the running one')
assert.equal(parsedLive.T!.currentEvent!.name, 'p16')
assert.equal(parsedLive.T!.lastEvent!.name, 'p15')
const around = windowAround(allSteps)
assert.deepEqual([around.visible[0]!.name, around.visible[around.visible.length - 1]!.name, around.before, around.after], ['p6', 'p26', 5, 14], 'ten steps before and after the current one')
assert.deepEqual(windowAround(allSteps.slice(10, 22)), { visible: allSteps.slice(10, 22), before: 0, after: 0 }, 'a list that fits the window is shown whole')
assert.equal(stepsOf({ feedback: null }, parsedLive.W).length, 0, 'a task with no events has no steps')
assert.equal(feedbackFromLive(parsedLive.T, null)!.stages.length, 40, 'the feedback dialog lists them all')
assert.equal(stepsOf({ feedback: null }, parseLive(JSON.stringify({ T: { taskState: 'PAUSED', events: evs } })).T)[15]!.status, 'interrupted', 'a paused task shows its current step as paused')

// ---- Shared zoom ----
import { TIME_ZOOM, clampTimeZoom, daySlotWidth, followDateZoom } from '../app/utils/layout.ts'
// every date chart is its own proportion of the one shared date zoom: the reference size at the default zoom
assert.deepEqual([28, 48, 64].map(ref => followDateZoom(ZOOM.initial, ref)), [28, 48, 64], 'unchanged at the default zoom')
assert.deepEqual([28, 48, 64].map(ref => followDateZoom(ZOOM.max, ref)), [51, 87, 116], 'wider when zoomed in')
assert.deepEqual([28, 48, 64].map(ref => followDateZoom(ZOOM.min, ref)), [9, 15, 20], 'narrower when zoomed out')
assert.equal(followDateZoom(ZOOM.min, 48, 14), 15)
assert.equal(followDateZoom(ZOOM.min, 20, 14), 14, 'a floor keeps columns usable')
for (let z = ZOOM.min; z < ZOOM.max; z += 8) assert.ok(followDateZoom(z + 8, 28) >= followDateZoom(z, 28), 'monotonic: zooming in never narrows a chart')
// the workbench day scale: a whole day is 96 px at the default zoom, and scales with it
assert.equal(daySlotWidth(ZOOM.initial) * 48, 96)
assert.ok(daySlotWidth(ZOOM.max) > daySlotWidth(ZOOM.min))
// time zoom (px per 30-minute slot), shared by the monitor day view and the workbench hour scales
assert.deepEqual([clampTimeZoom(1), clampTimeZoom(999), clampTimeZoom(20.4), clampTimeZoom(Number.NaN)], [8, 48, 20, 20])
assert.equal(TIME_ZOOM.min < TIME_ZOOM.initial && TIME_ZOOM.initial < TIME_ZOOM.max, true)
assert.equal(TIME_ZOOM.initial * 2, 40, 'the 30-minute scale is twice the hour scale')

// Vue hands the operations deeply proxied state; none of them may rely on structuredClone or other proxy-hostile calls.
const deepProxy = <T extends object>(value: T): T => new Proxy(value, {
  get: (target, key, receiver) => { const v = Reflect.get(target, key, receiver); return v && typeof v === 'object' ? deepProxy(v as object) : v }
})
const proxied = deepProxy(me)
assert.doesNotThrow(() => moveToToday(proxied, ['A-1', 'A-2'], TODAY, 'T0', cal))
assert.doesNotThrow(() => monitorShift(proxied, 'A-3', 48, TODAY, cal))
assert.doesNotThrow(() => applyFeedback(deepProxy(resumed), 'A-1', feedbackOf('running', 'running')))
assert.doesNotThrow(() => controlExecution(deepProxy(grp), 'A-1', 'start', TODAY, NOW, cal))
assert.doesNotThrow(() => completeArrangement(deepProxy(initialState()).tasks.length ? initialState() : deepProxy(configure(mk([['p', 1]]), 'A-1', [])), 'sat-a', TODAY, cal))
assert.doesNotThrow(() => publishPlan(deepProxy(me)))


// the backend's run state is corrected from the steps: on the real backend (2026-12-01) a run reported COMPLETED at step 27 of 42
// and PAUSED from step 35 while steps went on finishing
{
  const snap = (state: string, done: number, total = 42) => parseLive(JSON.stringify({ T: { taskState: state, total, events: Array.from({ length: total }, (_, i) => i < done ? { serial: i + 1, name: `S${i + 1}`, endTime: '2026-12-01 10:07:00', executionStatus: true } : { serial: i + 1, name: `S${i + 1}` }) } }))
  const progress = new Map<string, number>()
  let seen: Record<string, ReturnType<typeof parseLive>[string]> = {}
  const step = (raw: ReturnType<typeof parseLive>, at: number) => { seen = { ...seen, ...correctLive(raw, seen, progress, at) }; return String(seen.T!.taskState) }
  assert.equal(step(snap('COMPLETED', 27), 0), 'COMPLETED', 'first snapshot: no progress seen yet, the backend\'s word stands')
  assert.equal(step(snap('COMPLETED', 28), 6_000), 'RUNNING', 'a step finished and others are still to do: running, not completed')
  assert.equal(seen.T!.currentEvent?.name, 'S29', 'the step after the last finished one is the current step')
  assert.equal(step(snap('COMPLETED', 28), 7_000), 'RUNNING', 'between two steps it stays running')
  assert.equal(step(snap('PAUSED', 35), 40_000), 'RUNNING', 'PAUSED while steps keep finishing: running')
  assert.equal(step(snap('PAUSED', 36), 51_000), 'RUNNING')
  assert.equal(step(snap('PAUSED', 36), 51_000 + PROGRESS_WINDOW_MS), 'PAUSED', 'no step for the whole window: really paused')
  assert.equal(step(snap('COMPLETED', 42), 200_000), 'COMPLETED', 'every step finished: completed')
  // a run that stopped early (failed step, Stop) is left as the backend says
  const stopped = new Map<string, number>()
  assert.equal(correctLive(snap('COMPLETED', 10), {}, stopped, 0).T!.taskState, 'COMPLETED')
  assert.equal(correctLive(snap('COMPLETED', 10), snap('COMPLETED', 10), stopped, 60_000).T!.taskState, 'COMPLETED', 'no progress: not turned into running')
  // what the app makes of it
  const corrected = correctLive(snap('COMPLETED', 30), snap('COMPLETED', 29), new Map(), 1_000)
  const task = { ...liveTasks[0]!, id: 'T', status: 'running' as const }
  assert.equal(applyLiveStatuses([task], corrected).tasks[0]!.status, 'running', 'the task stays running, so the log on the right lists it')
  assert.equal(stepsOf(task, corrected.T).filter(x => x.status === 'running').length, 1, 'one step is shown as running')
}

// ---- Lead and follow-on tasks (timing) ----
{
  const { taskTimes, timingError, setTiming, timingProblems, roleOf, clockOf } = await import('../app/utils/planning/timing.ts')
  let st = mk([['lead', 1], ['next', 1], ['last', 1]])
  // tasks of 2 h each, created without a role
  st = { ...st, tasks: st.tasks.map(t => ({ ...t, plannedHours: 2, baseSlots: 4, durationSlots: 4 })) }
  assert.equal(roleOf(st.tasks[0]!), 'follower', 'a task without a start time is a follow-on task')
  assert.equal(roleOf({ predecessors: [], startTime: '09:00' }), 'lead')
  assert.equal(roleOf({ predecessors: ['A-1'], startTime: '09:00' }), 'follower', 'a task with a line follows it')
  assert.match(timingError(st.tasks[0]!)!, /Follow-on task {name} needs a prerequisite/, 'a follow-on task without a line is refused on save')
  assert.equal(taskTimes(st.tasks, 15).get('A-1')!.missing, 'link')
  assert.match(timingError({ predecessors: [], startTime: null }, 'lead')!, /needs a start time/, 'a lead task without a start time is refused')
  assert.match(timingError({ predecessors: ['A-1'], startTime: '09:00' }, 'lead')!, /no prerequisites/)
  assert.equal(timingError({ predecessors: ['A-1'], startTime: null }), null)
  assert.equal(timingError({ predecessors: [], startTime: '09:00' }), null)
  throws(() => setTiming(st, 'A-1', { role: 'lead', startTime: null, predecessors: [] }), /Task lead starts a sequence/)
  throws(() => setTiming(st, 'A-2', { role: 'follower', startTime: null, predecessors: [] }), /Follow-on task next needs a prerequisite/)
  st = setRequestedDate(st, 'A-1', '2026-11-16')
  st = setTiming(st, 'A-1', { role: 'lead', startTime: '10:00', predecessors: [] })
  st = setTiming(st, 'A-2', { role: 'follower', startTime: null, predecessors: ['A-1'] })
  st = setTiming(st, 'A-3', { role: 'follower', startTime: null, predecessors: ['A-2'] })
  const times = taskTimes(st.tasks, 15)
  const at = (id: string) => { const x = times.get(id)!; return x.start == null ? null : `${dateOf(Math.floor(x.start / 1440))} ${clockOf(x.start)}` }
  assert.equal(at('A-1'), '2026-11-16 10:00', 'a lead task starts at its own time on its date')
  assert.equal(at('A-2'), '2026-11-16 12:15', 'ends 12:00, plus 15 minutes')
  assert.equal(at('A-3'), '2026-11-16 14:30', 'computed along the chain')
  assert.equal(taskTimes(st.tasks, 0).get('A-2')!.start! % 1440, 12 * 60, 'no interval: right after')
  // dynamic: moving the lead moves the chain
  const later = setTiming(st, 'A-1', { role: 'lead', startTime: '22:30', predecessors: [] })
  assert.equal(clockOf(taskTimes(later.tasks, 15).get('A-3')!.start!), '03:00')
  assert.equal(dateOf(Math.floor(taskTimes(later.tasks, 15).get('A-3')!.start! / 1440)), '2026-11-17', 'a chain can run into the next day')
  // the example: 9:00, 2 h, then two follow-on tasks of 2 h with 15 min lines -> expected 11:15 and 13:30
  const nine = setTiming(st, 'A-1', { role: 'lead', startTime: '09:00', predecessors: [] })
  assert.deepEqual(['A-2', 'A-3'].map(id => clockOf(taskTimes(nine.tasks, 15).get(id)!.start!)), ['11:15', '13:30'])
  // the duration is the planned working time, which the edit dialog changes
  assert.equal(clockOf(taskTimes(nine.tasks.map(t => t.id === 'A-1' ? { ...t, baseSlots: 5 } : t), 15).get('A-2')!.start!), '11:45', '2.5 h ends 11:30, + 15 min')
  // one line's own interval changes only what comes after it
  const { setLinkInterval, linkInterval } = await import('../app/utils/planning/timing.ts')
  const slow = setLinkInterval(nine, 'A-2', 'A-1', 45)
  assert.equal(linkInterval(slow.tasks.find(t => t.id === 'A-2')!, 'A-1', 15), 45)
  assert.deepEqual(['A-1', 'A-2', 'A-3'].map(id => clockOf(taskTimes(slow.tasks, 15).get(id)!.start!)), ['09:00', '11:45', '14:00'])
  assert.equal(clockOf(taskTimes(setLinkInterval(slow, 'A-2', 'A-1', null).tasks, 15).get('A-2')!.start!), '11:15', 'empty goes back to the strategy interval')
  assert.equal(clockOf(taskTimes(slow.tasks, 30).get('A-3')!.start!), '14:15', 'other lines follow the strategy interval')
  for (const bad of [-1, 1441, 2.5, 'x']) throws(() => setLinkInterval(nine, 'A-2', 'A-1', bad), /0–1440/)
  assert.equal(slow.tasks.find(t => t.id === 'A-2')!.intervalMinutes, 45, 'kept on the task the line points to (one per task, as in the backend)')
  const { setPlannedHours } = await import('../app/utils/planning/timing.ts')
  assert.equal(setPlannedHours(nine, 'A-1', 3).tasks.find(t => t.id === 'A-1')!.plannedHours, 3)
  for (const bad of [0, 1.5, -2]) throws(() => setPlannedHours(nine, 'A-1', bad), /whole number/)
  throws(() => setLinkInterval(nine, 'A-3', 'A-1', 10), /no line/)
  // the latest prerequisite wins
  const two = setTiming(setTiming(st, 'A-3', { role: 'lead', startTime: '16:00', predecessors: [] }), 'A-2', { role: 'follower', startTime: null, predecessors: ['A-1', 'A-3'] })
  assert.equal(taskTimes(two.tasks, 15).get('A-2')!.start, null, 'A-3 has no date yet, so A-2 cannot be timed')
  const two2 = setRequestedDate(two, 'A-3', '2026-11-16')
  assert.equal(clockOf(taskTimes(two2.tasks, 15).get('A-2')!.start!), '18:15')
  // a lead without a date, or a follow-on task behind it, has no time yet
  assert.equal(taskTimes(setRequestedDate(st, 'A-1', null).tasks, 15).get('A-1')!.missing, 'date')
  assert.equal(taskTimes(setRequestedDate(st, 'A-1', null).tasks, 15).get('A-2')!.missing, 'prerequisite')
  // switching to lead drops the prerequisites; to follow-on keeps the (unused) start time
  const switched = setTiming(st, 'A-2', { role: 'lead', startTime: '08:00', predecessors: ['A-1'] })
  assert.deepEqual(switched.tasks.find(t => t.id === 'A-2')!.predecessors, [])
  assert.equal(setTiming(switched, 'A-2', { role: 'follower', startTime: null, predecessors: ['A-1'] }).tasks.find(t => t.id === 'A-2')!.startTime, null, 'a follow-on task has no time of its own')
  throws(() => setTiming(st, 'A-1', { role: 'follower', startTime: null, predecessors: ['A-3'] }), /cycle/)
  throws(() => setTiming(st, 'A-1', { role: 'follower', startTime: null, predecessors: ['Z-9'] }), /same satellite/)
  throws(() => setTiming(st, 'A-1', { role: 'lead', startTime: '9:5', predecessors: [] }), /start time/)
  assert.deepEqual(timingProblems(st.tasks).map(p => p.task.id), [])
  assert.deepEqual(timingProblems(mk([['x', 1]]).tasks).map(p => p.task.id), ['A-1'])
  // removing the last line leaves an unlinked follow-on task (allowed; refused only when the arrangement is saved)
  const unlinked = updateRelations(st, 'A-3', [])
  assert.equal(taskTimes(unlinked.tasks, 15).get('A-3')!.missing, 'link')
  assert.deepEqual(timingProblems(unlinked.tasks).map(p => p.task.id), ['A-3'])
  // new tasks: the role is checked when one is given
  const base = mk([['a', 1]])
  throws(() => createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'lead', startTime: '' }), /needs a start time/)
  const fresh = createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'follower' }).task
  assert.deepEqual([fresh.predecessors, fresh.startTime, roleOf(fresh)], [[], null, 'follower'], 'a follow-on task is created without a line; it is drawn on the board')
  throws(() => createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'follower', predecessors: ['Z-9'] }), /same satellite/)
  throws(() => createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'lead', startTime: '25:00' }), /HH:mm/)
  const lead = createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'lead', startTime: '08:50', predecessors: ['A-1'] }).task
  assert.equal(lead.startTime, '08:50')
  assert.deepEqual(lead.predecessors, [], 'a lead task takes no prerequisites')
  const follower = createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, role: 'follower', startTime: '08:50', predecessors: ['A-1'] }).task
  assert.deepEqual([follower.predecessors, follower.startTime, follower.relationsConfigured], [['A-1'], null, true])
  assert.equal(createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1 }).task.startTime, null, 'without a role: a follow-on task')
  assert.equal(createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, date: '2026-12-02' }).task.requestedDate, '2026-12-02', 'created on the cell it was dropped on')
  throws(() => createTask(base, { satelliteId: 'sat-a', name: 'b', plannedHours: 1, date: '2026-13-02' }), /Invalid date/)
  // saved data from before the interval existed
  const { upgradeState } = await import('../app/utils/planning/initial.ts')
  const old = initialState() as PlanningState
  const { taskIntervalMinutes: _drop, ...oldStrategy } = old.strategy
  const upgraded = upgradeState({ ...old, strategy: oldStrategy as never, monitorPlan: { savedAt: '', version: 1, strategy: oldStrategy as never, satellites: [], tasks: [] } })
  assert.equal(upgraded.strategy.taskIntervalMinutes, 15)
  assert.equal(upgraded.monitorPlan!.strategy.taskIntervalMinutes, 15)
  // a column that ran away to the largest width (a resize whose release was missed) goes back to normal on load; others stay
  const wide = upgradeState({ ...old, layout: { ...old.layout, chartColumns: { 'board:s1': { '2026-12-03': 8, '2026-12-01': 1.2 }, 'monitor:month': { '2026-12-03': 8 } } } })
  assert.deepEqual(wide.layout.chartColumns, { 'board:s1': { '2026-12-01': 1.2 } })
}

// ---- Board tasks reach Task Monitoring ----
{
  const { scheduleFromBoard } = await import('../app/utils/planning/boardSchedule.ts')
  const { setTiming } = await import('../app/utils/planning/timing.ts')
  const { cellsBySatellite } = await import('../app/utils/planning/monitor.ts')
  let st = mk([['lead', 1], ['next', 1], ['loose', 1]])
  st = { ...st, tasks: st.tasks.map(t => ({ ...t, plannedHours: 2, baseSlots: 4, durationSlots: 4 })) }
  st = setRequestedDate(setRequestedDate(st, 'A-1', '2026-11-16'), 'A-3', '2026-11-17')
  st = setTiming(st, 'A-1', { role: 'lead', startTime: '09:00', predecessors: [] })
  st = setTiming(st, 'A-2', { role: 'follower', startTime: null, predecessors: ['A-1'] })
  assert.equal(st.monitorPlan, null)
  // without a device nothing is booked until Save, which gives random free devices once the planner agreed
  assert.deepEqual(scheduleFromBoard(st, {}, cal).booked, [], 'no device: not booked by a board edit')
  const { tasksWithoutDevice } = await import('../app/utils/planning/boardSchedule.ts')
  assert.deepEqual(tasksWithoutDevice(st, ['A-1', 'A-2', 'A-3'], cal).map(t => t.id), ['A-1', 'A-3'], 'Save asks about the dated tasks without a device')
  const r = scheduleFromBoard(st, { assignDevices: true, random: () => 0.99 }, cal)
  assert.deepEqual(r.booked, ['A-1', 'A-2', 'A-3'])
  const by = (id: string) => r.state.tasks.find(t => t.id === id)!
  assert.equal(formatSlot(by('A-1').startSlot), '2026-11-16 09:00', 'a first task is booked at its start time')
  assert.equal(formatSlot(by('A-2').startSlot), '2026-11-16 11:30', 'a follow-on task from the step after 11:15')
  assert.equal(formatSlot(by('A-3').startSlot), '2026-11-17 09:00', 'no line yet: start of working hours on its date')
  assert.ok(r.state.monitorPlan, 'the first booking publishes a plan')
  assert.ok(r.state.tasks.every(t => cal.catalog.includes(t.equipment!)), 'each got a device from the catalogue')
  assert.notEqual(by('A-1').equipment, cal.catalog[0], 'a random one, not always the first')
  assert.equal(cellsBySatellite(r.state.monitorPlan!, 'sat-a', '2026-11-12').get('2026-11-16')?.length, 2, 'Task Monitoring shows them on their date')
  // nothing changes a second time
  assert.deepEqual(scheduleFromBoard(r.state, {}, cal).booked, [])
  // a later start on the board moves the chain; opening monitoring (keepScheduled) leaves booked blocks alone
  const later = setTiming(r.state, 'A-1', { role: 'lead', startTime: '10:00', predecessors: [] })
  assert.deepEqual(scheduleFromBoard(later, { keepScheduled: true }, cal).booked, [])
  const moved = scheduleFromBoard(later, {}, cal)
  assert.deepEqual(moved.booked, ['A-1', 'A-2'])
  assert.equal(formatSlot(moved.state.monitorPlan!.tasks.find(t => t.id === 'A-2')!.startSlot), '2026-11-16 12:30', 'the plan follows')
  // a booking is one continuous run from the start, not working time: 17:22 for 2 h stays on its day
  const late = scheduleFromBoard(setTiming(r.state, 'A-1', { role: 'lead', startTime: '17:22', predecessors: [] }), {}, cal).state
  const lead1 = late.tasks.find(t => t.id === 'A-1')!
  assert.deepEqual([lead1.segments.length, formatSlot(lead1.startSlot), formatSlot(lead1.endSlot)], [1, '2026-11-16 17:00', '2026-11-16 19:00'], 'not split at the end of working hours')
  const next2 = late.tasks.find(t => t.id === 'A-2')!
  assert.deepEqual([next2.segments.length, formatSlot(next2.startSlot)], [1, '2026-11-16 20:00'], 'the follow-on task runs that evening too (17:22 + 2 h + 15 min = 19:37, booked from 20:00)')
  // only a run that really passes midnight covers two days
  const night = scheduleFromBoard(setTiming(r.state, 'A-1', { role: 'lead', startTime: '23:00', predecessors: [] }), {}, cal).state.tasks.find(t => t.id === 'A-1')!
  assert.deepEqual([night.segments.length, formatSlot(night.endSlot)], [2, '2026-11-17 01:00'])
  // a booking split by the old working-hours rule is booked again, continuously
  const split = { ...r.state, tasks: r.state.tasks.map(t => t.id === 'A-1' ? { ...t, segments: [{ start: t.startSlot!, end: t.startSlot! + 2 }, { start: t.startSlot! + 48, end: t.startSlot! + 50 }], endSlot: t.startSlot! + 50 } : t) }
  const mended = scheduleFromBoard(split, {}, cal)
  assert.ok(mended.booked.includes('A-1'))
  assert.equal(mended.state.tasks.find(t => t.id === 'A-1')!.segments.length, 1)
  // started work is never moved
  const running = { ...later, tasks: later.tasks.map(t => t.id === 'A-1' ? { ...t, status: 'running' as const } : t) }
  assert.ok(!scheduleFromBoard(running, {}, cal).booked.includes('A-1'))
  // one task that cannot be booked never stops the others, and is reported
  const odd = { ...st, tasks: st.tasks.map(t => t.id === 'A-1' ? { ...t, equipment: 'Old device' } : t) }
  const r2 = scheduleFromBoard(odd, { assignDevices: true }, cal)
  assert.deepEqual(r2.booked, ['A-1', 'A-2', 'A-3'], 'a device the catalogue does not know is replaced')
  // a task that finished before it was ever booked still shows on its date, keeping its status
  const done = { ...st, tasks: st.tasks.map(t => t.id === 'A-2' ? { ...t, status: 'succeeded' as const } : t) }
  const r3 = scheduleFromBoard(done, { keepScheduled: true }, cal)
  const a2 = r3.state.tasks.find(t => t.id === 'A-2')!
  assert.deepEqual([a2.status, formatSlot(a2.startSlot)], ['succeeded', '2026-11-16 11:30'])
  assert.ok(r3.state.monitorPlan!.tasks.some(t => t.id === 'A-2'), 'and joins the monitoring plan')
  // once it has slots it is never moved again
  const r4 = scheduleFromBoard(setTiming(r3.state, 'A-1', { role: 'lead', startTime: '13:00', predecessors: [] }), {}, cal)
  assert.equal(formatSlot(r4.state.tasks.find(t => t.id === 'A-2')!.startSlot), '2026-11-16 11:30')
}

{
  const { plantMinuteNow } = await import('../app/utils/planning/time.ts')
  assert.equal(plantMinuteNow(new Date('2026-12-03T09:22:30Z')), dayIndex('2026-12-03') * 1440 + 17 * 60 + 22, 'plant time (UTC+8), in minutes')
  assert.equal(plantMinuteNow(new Date('2026-12-03T16:05:00Z')), dayIndex('2026-12-04') * 1440 + 5, 'past midnight in the plant')
}

console.log('All planning rule checks passed')
