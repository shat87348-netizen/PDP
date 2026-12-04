import type { PlanningState, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { workWindow } from './schedule.ts'
import { SLOTS_PER_DAY, dayIndex, isValidDate } from './time.ts'
import { buildSegments, normalizeSegments, overtimeSlotCount, resizeSegments, shiftSegments, withSegments } from './segments.ts'

const EDITABLE: ReadonlySet<string> = new Set(['pending_arrangement', 'pending_allocation', 'pending_dispatch', 'dispatched'])

/** The workbench arranges work that has not started: running and finished tasks are read-only there (they move in Task Monitoring). */
export const isScheduleEditable = (task: TestTask): boolean => EDITABLE.has(task.status)

/** Tasks that can be dragged in from the bottom list. */
export const placeableTasks = (tasks: TestTask[]): TestTask[] => tasks.filter(t => isScheduleEditable(t) && !t.segments.length)

const find = (state: PlanningState, id: string): TestTask => {
  const task = state.tasks.find(t => t.id === id)
  if (!task) throw new PlanningError(`Task ${id} does not exist`)
  if (!isScheduleEditable(task)) {
    throw new PlanningError(`${id} is running or finished, so its schedule is read-only`)
  }
  return task
}

const checkDevice = (equipment: string, calendar: Calendar) => {
  if (!calendar.catalog.includes(equipment)) throw new PlanningError('Choose a device from the catalog')
}

/** Applies a new schedule. An edit to a dispatched task returns it to pending dispatch; overtime switches the global flag on. */
function commit(state: PlanningState, task: TestTask, equipment: string, segments: ReturnType<typeof normalizeSegments>, calendar: Calendar, base?: number): PlanningState {
  const updated: TestTask = {
    ...withSegments({ ...task, baseSlots: base ?? task.baseSlots }, equipment, segments),
    arranged: true,
    status: task.status === 'dispatched' || task.status === 'pending_arrangement' || task.status === 'pending_allocation' ? 'pending_dispatch' : task.status,
    planningIssue: null
  }
  const tasks = state.tasks.map(t => t.id === task.id ? updated : t)
  const overtime = updated.segments.length && overtimeSlotCount(updated.segments, state.strategy, calendar) > 0
  return { ...state, tasks, overtimeEnabled: state.overtimeEnabled || !!overtime }
}

/** Move a scheduled task by `delta` slots (whole days = multiples of 48) and optionally to another device. */
export function shiftTask(state: PlanningState, taskId: string, delta: number, equipment?: string, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  if (!task.segments.length || !task.equipment) throw new PlanningError('Place the task on the timeline first')
  const device = equipment ?? task.equipment
  checkDevice(device, calendar)
  if (delta === 0 && device === task.equipment) return state
  return commit(state, task, device, shiftSegments(task.segments, delta), calendar)
}

export function resizeTask(state: PlanningState, taskId: string, index: number, edge: 'start' | 'end', delta: number, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  if (!task.equipment) throw new PlanningError('Place the task on the timeline first')
  if (delta === 0) return state
  return commit(state, task, task.equipment, resizeSegments(task, index, edge, delta, state.strategy, calendar), calendar)
}

/** Drop an unscheduled task onto a device at a start slot. */
export function placeTask(state: PlanningState, taskId: string, equipment: string, startSlot: number, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  checkDevice(equipment, calendar)
  return commit(state, task, equipment, buildSegments(startSlot, task.baseSlots, state.strategy, calendar), calendar)
}

export interface ManualSchedule { equipment: string, startSlot: number, durationSlots: number }

/** Manual entry: device, start and working duration. The duration becomes the task's planned work. */
export function setTaskSchedule(state: PlanningState, taskId: string, input: ManualSchedule, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  checkDevice(input.equipment, calendar)
  return commit(state, task, input.equipment, buildSegments(input.startSlot, input.durationSlots, state.strategy, calendar), calendar, input.durationSlots)
}

export function tasksWithOvertime(state: PlanningState, calendar: Calendar = DEMO_CALENDAR): TestTask[] {
  return state.tasks.filter(t => t.status !== 'cancelled' && t.segments.length && overtimeSlotCount(t.segments, state.strategy, calendar) > 0)
}

/** Turning the global switch off requires every scheduled, non-cancelled task to be back inside working time. */
export function setOvertimeEnabled(state: PlanningState, enabled: boolean, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  if (!enabled) {
    const outside = tasksWithOvertime(state, calendar)
    if (outside.length) throw new PlanningError(`${outside.map(t => t.id).join(', ')} still ${outside.length === 1 ? 'has' : 'have'} time outside working hours. Move ${outside.length === 1 ? 'it' : 'them'} back first.`)
  }
  return { ...state, overtimeEnabled: enabled }
}

/** "Complete": publish the current schedule for the monitoring views. Execution status is untouched. */
export function publishPlan(state: PlanningState, now = new Date()): PlanningState {
  const clone = JSON.parse(JSON.stringify({ strategy: state.strategy, satellites: state.satellites, tasks: state.tasks })) as Pick<PlanningState, 'strategy' | 'satellites' | 'tasks'>
  return { ...state, monitorPlan: { ...clone, savedAt: now.toISOString(), version: (state.monitorPlan?.version ?? 0) + 1 } }
}

/** Optional finish-by date. Any task that is not cancelled can have one; lateness is reported, never blocking. */
export function setMilestone(state: PlanningState, taskId: string, date: string | null): PlanningState {
  const task = state.tasks.find(t => t.id === taskId)
  if (!task) throw new PlanningError(`Task ${taskId} does not exist`)
  if (task.status === 'cancelled') throw new PlanningError(`${taskId} is cancelled`)
  if (date != null && !isValidDate(date)) throw new PlanningError('Enter a valid milestone date')
  if (task.milestone === date) return state
  return { ...state, tasks: state.tasks.map(t => t.id === taskId ? { ...t, milestone: date } : t) }
}

/**
 * Book a task as one continuous run of `slots` from `startSlot` on `equipment`: the backend starts a task at its time and runs it
 * straight through, so nights, weekends and working hours are not skipped. It only spans two days when it really runs past midnight
 * (stored as one piece per day). The run becomes the task's planned work.
 */
export function setTaskRun(state: PlanningState, taskId: string, equipment: string, startSlot: number, slots: number, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  checkDevice(equipment, calendar)
  if (!Number.isInteger(slots) || slots < 1) throw new PlanningError('The working duration must be a positive number of hours in 30-minute steps')
  return commit(state, task, equipment, normalizeSegments([{ start: startSlot, end: startSlot + slots }]), calendar, slots)
}

/** Replace a task's occupied intervals and device as given (API and manual tools). Same rules as the timeline edits. */
export function setTaskSegments(state: PlanningState, taskId: string, equipment: string, segments: Array<{ start: number, end: number }>, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const task = find(state, taskId)
  checkDevice(equipment, calendar)
  return commit(state, task, equipment, normalizeSegments(segments), calendar)
}

/**
 * A device and start slot for a task that has a date but no place on the timeline: a random start inside that day's working
 * window on a random device, preferring a spot no other task occupies (after a few tries any spot is accepted).
 */
export function randomPlacement(state: PlanningState, task: TestTask, date: string, calendar: Calendar = DEMO_CALENDAR, random: () => number = Math.random): { equipment: string, startSlot: number } {
  const win = workWindow(state.strategy)
  const room = Math.max(0, win.end - win.start - task.baseSlots)
  const base = dayIndex(date) * SLOTS_PER_DAY + win.start
  const busy = (equipment: string, start: number) => state.tasks.some(t => t.id !== task.id && t.equipment === equipment && t.segments.some(seg => seg.start < start + task.baseSlots && seg.end > start))
  let pick = { equipment: calendar.catalog[0]!, startSlot: base }
  for (let attempt = 0; attempt < 24; attempt++) {
    pick = { equipment: calendar.catalog[Math.floor(random() * calendar.catalog.length)]!, startSlot: base + Math.floor(random() * (room + 1)) }
    if (!busy(pick.equipment, pick.startSlot)) break
  }
  return pick
}
