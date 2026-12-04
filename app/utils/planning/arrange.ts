import type { PlanningState, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { allocate, buildBookings } from './schedule.ts'
import { withSegments } from './segments.ts'
import { SLOTS_PER_DAY, dayIndex, dayOfSlot, dateOf, isValidDate } from './time.ts'

/** Statuses in which prerequisites and schedule can no longer be edited. */
// The front end puts no lock on a task: any block can be dragged and any task's prerequisites can change. Only the backend may refuse
// (and the app then shows what it said).
export const isLocked = (_task: TestTask): boolean => false
export const canMoveOnBoard = (_task: TestTask): boolean => true

const find = (state: PlanningState, id: string): TestTask => {
  const task = state.tasks.find(item => item.id === id)
  if (!task) throw new PlanningError(`Task ${id} does not exist`)
  return task
}

const replace = (state: PlanningState, updated: TestTask): PlanningState =>
  ({ ...state, tasks: state.tasks.map(task => task.id === updated.id ? updated : task) })

export function hasCycle(tasks: Array<Pick<TestTask, 'id' | 'predecessors'>>): boolean {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (id: string): boolean => {
    if (state.get(id) === 'visiting') return true
    if (state.get(id) === 'done') return false
    state.set(id, 'visiting')
    for (const pred of byId.get(id)?.predecessors ?? []) if (visit(pred)) return true
    state.set(id, 'done')
    return false
  }
  return tasks.some(task => visit(task.id))
}

/** Save prerequisites. An empty list is an explicit "no prerequisites", different from "not configured". */
export function updateRelations(state: PlanningState, taskId: string, predecessors: string[]): PlanningState {
  const task = find(state, taskId)
  if (isLocked(task)) throw new PlanningError('This task is running, ended or cancelled, so its prerequisites cannot change')
  const unique = [...new Set(predecessors)]
  const candidates = new Set(state.tasks.filter(t => t.satelliteId === task.satelliteId && t.id !== task.id && t.status !== 'cancelled').map(t => t.id))
  if (unique.some(id => !candidates.has(id))) throw new PlanningError('Prerequisites must be other active tasks of the same satellite')
  const proposed = state.tasks.map(t => t.id === taskId ? { ...t, predecessors: unique } : t)
  if (hasCycle(proposed)) throw new PlanningError('These prerequisites would create a dependency cycle')
  const changed = JSON.stringify([...task.predecessors].sort()) !== JSON.stringify([...unique].sort())
  const reopen = changed && ['dispatched', 'succeeded', 'failed'].includes(task.status)
  const next = replace(state, { ...task, predecessors: unique, relationsConfigured: true, status: reopen ? 'pending_dispatch' : task.status })
  // The saved monitoring plan follows the prerequisites too. The backend does not return them (its /task/list always sends an
  // empty list), so the plan is where a reload finds them again; a stale copy there would bring back a removed link.
  const plan = next.monitorPlan
  if (!changed || !plan?.tasks.some(t => t.id === taskId)) return next
  return { ...next, monitorPlan: { ...plan, tasks: plan.tasks.map(t => t.id === taskId ? { ...t, predecessors: unique, relationsConfigured: true } : t) } }
}

/** Set or clear the earliest requested start date of a task that is not arranged yet. */
export function setRequestedDate(state: PlanningState, taskId: string, date: string | null): PlanningState {
  const task = find(state, taskId)
  if (task.arranged) throw new PlanningError('Arranged tasks are rescheduled, not given a requested date')
  if (date != null && !isValidDate(date)) throw new PlanningError('Invalid date')
  return replace(state, { ...task, requestedDate: date })
}

function lowerBound(task: TestTask, tasks: TestTask[], today: string, bufferDays: number, notBeforeDate: string | null): number | string {
  let bound = dayIndex(today) * SLOTS_PER_DAY
  if (notBeforeDate) bound = Math.max(bound, dayIndex(notBeforeDate) * SLOTS_PER_DAY)
  for (const id of task.predecessors) {
    const pred = tasks.find(t => t.id === id)
    if (!pred || pred.startSlot == null || pred.endSlot == null) {
      return `Prerequisite ${id} has no time and device yet. Arrange or reschedule it first.`
    }
    bound = Math.max(bound, pred.endSlot + bufferDays * SLOTS_PER_DAY)
  }
  return bound
}

export interface ArrangementResult { state: PlanningState, scheduled: string[], failed: string[] }

/**
 * "Complete Arrangement": every task of the satellite that is waiting leaves the pending area and is allocated in
 * prerequisite order. A task with no prerequisites is simply independent: saving prerequisites is optional. A failed allocation keeps the arrangement (status pending_allocation, with a reason)
 * and never blocks independent tasks.
 */
export function completeArrangement(state: PlanningState, satelliteId: string, today: string, calendar: Calendar = DEMO_CALENDAR): ArrangementResult {
  const inSatellite = state.tasks.filter(t => t.satelliteId === satelliteId && !t.arranged && t.status === 'pending_arrangement')
  if (!inSatellite.length) throw new PlanningError('There are no tasks waiting for arrangement')
  if (hasCycle(state.tasks)) throw new PlanningError('The prerequisites contain a dependency cycle')

  let tasks = state.tasks.map(t => ({ ...t }))
  const bookings = buildBookings(tasks)
  const remaining = new Set(inSatellite.map(t => t.id))
  const scheduled: string[] = []
  const failed: string[] = []

  while (remaining.size) {
    const current = tasks.find(t => remaining.has(t.id) && t.predecessors.every(id => !remaining.has(id)))
    if (!current) throw new PlanningError('The tasks waiting for arrangement contain a dependency cycle')
    remaining.delete(current.id)
    current.arranged = true
    const bound = lowerBound(current, tasks, today, state.strategy.taskBufferDays, current.requestedDate)
    const allocation = typeof bound === 'number'
      ? allocate(current.baseSlots, bound, bookings, state.strategy, calendar)
      : null
    if (!allocation) {
      current.status = 'pending_allocation'
      current.planningIssue = typeof bound === 'string' ? bound : 'No free device and working time was found for this task. Adjust it manually.'
      failed.push(current.id)
      continue
    }
    Object.assign(current, withSegments(current, allocation.equipment, allocation.segments), { status: 'pending_dispatch', planningIssue: null })
    bookings.set(allocation.equipment, [...(bookings.get(allocation.equipment) ?? []), ...allocation.segments])
    scheduled.push(current.id)
  }
  tasks = tasks.map(t => ({ ...t }))
  return { state: { ...state, tasks }, scheduled, failed }
}

/**
 * Drag an arranged (or pending-allocation) task to another date: it is re-allocated from that date.
 * Nothing changes if the new placement is impossible or would end after a dependent starts.
 */
export function moveTask(state: PlanningState, taskId: string, date: string, today: string, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  if (!task.arranged) throw new PlanningError('Only arranged tasks can be moved')
  if (!isValidDate(date)) throw new PlanningError('Invalid date')
  const bound = lowerBound(task, state.tasks, today, state.strategy.taskBufferDays, date)
  if (typeof bound === 'string') throw new PlanningError(bound)
  const bookings = buildBookings(state.tasks, new Set([task.id]))
  const allocation = allocate(task.baseSlots, bound, bookings, state.strategy, calendar)
  if (!allocation) throw new PlanningError('No free device and working time was found from that date')
  const late = state.tasks.find(t => t.predecessors.includes(task.id) && t.startSlot != null && t.startSlot < allocation.endSlot)
  if (late) throw new PlanningError(`The task would finish after ${late.id} starts; move ${late.id} first`)
  return replace(state, { ...withSegments(task, allocation.equipment, allocation.segments), status: 'pending_dispatch', planningIssue: null })
}

/** The calendar date a task is shown under on the board, or null when it sits in the bottom area. */
export function laneDate(task: TestTask): string | null {
  if (task.arranged) return task.startSlot == null ? null : dateOf(dayOfSlot(task.startSlot))
  return task.requestedDate
}
