import type { PlanningState, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { scheduleKey } from './execution.ts'
import { allocate, buildBookings } from './schedule.ts'
import { shiftSegments, withSegments } from './segments.ts'
import { SLOTS_PER_DAY, dateOf, dayIndex, dayOfSlot } from './time.ts'
import { validateTasks, type Issue } from './validate.ts'
import { shiftTask } from './workbench.ts'

const EDITABLE: ReadonlySet<string> = new Set(['pending_dispatch', 'dispatched'])

/** Work that is over: its blocks can still be moved on the month view (the status stays), for example to tidy the plan or correct a date. */
const FINISHED: ReadonlySet<string> = new Set(['succeeded', 'failed', 'ended'])

/** Not yet executed and not part of an operated line (a started, stopped, failed or ended line locks its members). */
export const isMonitorEditable = (task: TestTask): boolean =>
  task.arranged && EDITABLE.has(task.status) && !task.executionLineState

/** A block can be dragged in the monitor: waiting work, or finished work. A started or paused line locks its tasks. */
export const isMonitorMovable = (task: TestTask): boolean => task.arranged && task.status !== 'cancelled'

const SCHEDULE_FIELDS = ['equipment', 'segments', 'startSlot', 'endSlot', 'durationSlots', 'baseSlots', 'arranged', 'status', 'planningIssue', 'monitorLineId'] as const

/** Copies the schedule of `ids` from the live tasks into the published snapshot. Other tasks' saved schedules are left alone. */
export function syncToPlan(state: PlanningState, ids: string[]): PlanningState {
  if (!state.monitorPlan) return state
  const selected = new Set(ids)
  const live = new Map(state.tasks.map(t => [t.id, t]))
  const saved = new Set(state.monitorPlan.tasks.map(t => t.id))
  const updated = state.monitorPlan.tasks.map((task) => {
    const source = live.get(task.id)
    if (!source || !selected.has(task.id)) return task
    const copy = JSON.parse(JSON.stringify(Object.fromEntries(SCHEDULE_FIELDS.map(f => [f, source[f]])))) as Partial<TestTask>
    return { ...task, ...copy }
  })
  // Tasks that were never published (an unarranged task placed from the tree, a new repeat run) join the snapshot whole.
  const added = ids.filter(id => !saved.has(id) && live.has(id)).map(id => JSON.parse(JSON.stringify(live.get(id))) as TestTask)
  return { ...state, monitorPlan: { ...state.monitorPlan, tasks: [...updated, ...added] } }
}

/** Throws unless the task may be edited from the monitor and its live schedule equals the saved one. */
function checkEditable(state: PlanningState, taskId: string, allowFinished = false): TestTask {
  const saved = state.monitorPlan?.tasks.find(t => t.id === taskId)
  if (!state.monitorPlan || !saved) throw new PlanningError('Save the arrangement first (use Complete in the workbench)')
  const live = state.tasks.find(t => t.id === taskId)
  if (!live) throw new PlanningError(`Task ${taskId} does not exist`)
  if (!(allowFinished ? isMonitorMovable(live) : isMonitorEditable(live))) throw new PlanningError(`${taskId} has started or its line is active, so its schedule is read-only`)
  return live
}

export interface MonitorMove { state: PlanningState, issues: Issue[] }

/**
 * Move a task's whole schedule by `deltaSlots` (whole days in the month view, 30-minute steps in the day view).
 * Only this task changes, in the live data and in the saved snapshot. Overtime, resource and dependency problems do
 * not stop the move: they are returned so the operator can see them.
 */
export function monitorShift(state: PlanningState, taskId: string, deltaSlots: number, today: string, calendar: Calendar = DEMO_CALENDAR): MonitorMove {
  const task = checkEditable(state, taskId, true)
  if (!Number.isInteger(deltaSlots)) throw new PlanningError('Move in 30-minute steps')
  if (deltaSlots === 0) return { state, issues: [] }
  const first = task.segments[0]!.start + deltaSlots
  const finished = !isMonitorEditable(task) // started or finished work moves as it is (its status stays); waiting work goes through the workbench rules
  const shifted = finished
    ? { ...state, tasks: state.tasks.map(t => t.id === taskId ? withSegments(t, t.equipment, shiftSegments(t.segments, deltaSlots)) : t) }
    : shiftTask(state, taskId, deltaSlots, undefined, calendar)
  const moved = syncToPlan(shifted, [taskId])
  return { state: moved, issues: validateTasks(moved.tasks, moved.strategy, calendar).filter(i => i.taskIds.includes(taskId)) }
}

/**
 * "Move to Today": tasks from earlier days that never ran are re-allocated into today's free time in prerequisite order,
 * keeping their total working time, and become one separate execution line. All or nothing.
 */
export function moveToToday(state: PlanningState, taskIds: string[], today: string, at = new Date().toISOString(), calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const ids = [...new Set(taskIds)]
  if (!ids.length) throw new PlanningError('Select at least one task')
  const todayStart = dayIndex(today) * SLOTS_PER_DAY
  const tasks = ids.map((id) => {
    const task = checkEditable(state, id)
    if (task.segments[0]!.start >= todayStart) throw new PlanningError(`${id} is not from an earlier day`)
    return JSON.parse(JSON.stringify(task)) as TestTask
  })

  const bookings = buildBookings(state.tasks, new Set(ids))
  const remaining = new Set(ids)
  const lineId = `move:${today}:${at}`
  const placed = new Map<string, TestTask>()
  while (remaining.size) {
    const task = tasks.find(t => remaining.has(t.id) && t.predecessors.every(p => !remaining.has(p)))
    if (!task) throw new PlanningError('The selected tasks contain a dependency cycle')
    remaining.delete(task.id)
    const bound = Math.max(todayStart, ...task.predecessors.map(p => placed.get(p)?.endSlot ?? 0))
    const preferred = task.equipment ? [task.equipment, ...calendar.equipment.filter(e => e !== task.equipment)] : calendar.equipment
    const allocation = allocate(task.durationSlots, bound, bookings, state.strategy, { ...calendar, equipment: preferred })
    if (!allocation || dateOf(dayOfSlot(allocation.startSlot)) !== today) {
      throw new PlanningError(`No free time today for ${task.id}. The saved plan is unchanged.`)
    }
    bookings.set(allocation.equipment, [...(bookings.get(allocation.equipment) ?? []), ...allocation.segments])
    placed.set(task.id, { ...withSegments(task, allocation.equipment, allocation.segments), status: 'pending_dispatch', planningIssue: null, monitorLineId: lineId })
  }
  const next = { ...state, tasks: state.tasks.map(t => placed.get(t.id) ?? t) }
  return syncToPlan(next, ids)
}
