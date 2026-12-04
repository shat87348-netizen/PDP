import type { PlanningState, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { syncToPlan } from './monitorEdit.ts'
import { taskTimes } from './timing.ts'
import { laneDate } from './arrange.ts'
import { parseTimeToSlot } from './strategy.ts'
import { SLOTS_PER_DAY, dayIndex } from './time.ts'
import { isScheduleEditable, publishPlan, setTaskRun } from './workbench.ts'
import { normalizeSegments, withSegments } from './segments.ts'
import { PlanningError } from './errors.ts'

/**
 * The board is where tasks are planned: a task with a date gets its time from the timing rules (a first task at its start time, a
 * follow-on task at its expected start), so it needs no trip to the day view. This books those times (device and 30-minute slots)
 * and puts the tasks into the monitoring plan, so Task Monitoring shows them on their dates.
 *
 * - `only`: the tasks to book; by default every task that has a time.
 * A dated task without a time yet (a follow-on task with no line) is booked at the start of working hours on its date.
 * - `keepScheduled`: leave tasks that already have slots where they are (used when Task Monitoring opens, so a block moved there by
 *   hand stays put); without it, a task whose time changed on the board is booked again at its new time.
 * - `assignDevices`: give a task that has no device a random free one. Only the board's Save does this, after the planner agreed;
 *   otherwise a task without a device is left unbooked (it waits for Save, or for a device chosen with its edit button).
 * Tasks that have started or finished are never moved. Returns the state and the tasks that were booked.
 */
export function scheduleFromBoard(
  state: PlanningState,
  options: { only?: string[], keepScheduled?: boolean, assignDevices?: boolean, random?: () => number } = {},
  calendar: Calendar = DEMO_CALENDAR
): { state: PlanningState, booked: string[], failed: Array<{ id: string, reason: string }> } {
  const times = taskTimes(state.tasks, state.strategy.taskIntervalMinutes)
  const wanted = options.only ? new Set(options.only) : null
  let next = state
  const booked: string[] = []
  // A task that cannot be booked is reported and skipped; it never stops the others.
  const failed: Array<{ id: string, reason: string }> = []
  for (const task of state.tasks) {
    if (wanted && !wanted.has(task.id)) continue
    if (task.status === 'cancelled') continue
    // Started or finished work keeps its slots. One that never had any (it ran before it was booked) is placed below so it shows
    // on its date; its status is left as it is.
    const readOnly = !isScheduleEditable(task)
    if ((readOnly || options.keepScheduled) && task.segments.length) continue
    const time = times.get(task.id)
    const current = next.tasks.find(t => t.id === task.id)!
    let startSlot: number
    if (time?.start != null) {
      // Devices are booked in 30-minute steps: a first task from the step it starts in, a follow-on task from the next step.
      startSlot = time.role === 'lead' ? Math.floor(time.start / 30) : Math.ceil(time.start / 30)
    } else {
      // No time yet (a follow-on task without a line): on its date at the start of working hours, until its line gives it one.
      const date = laneDate(current)
      if (!date || current.segments.length) continue
      startSlot = dayIndex(date) * SLOTS_PER_DAY + parseTimeToSlot(state.strategy.workStart)!
    }
    // Already booked there as one continuous run: nothing to do. (A booking split by working hours is booked again, continuously.)
    if (current.segments.length && current.startSlot === startSlot && current.endSlot === startSlot + current.baseSlots) continue
    // A device the catalogue does not know (from older data) counts as none.
    const own = current.equipment && calendar.catalog.includes(current.equipment) ? current.equipment : null
    if (!own && !readOnly && !options.assignDevices) continue
    const device = own ?? (readOnly ? freeDevices(next, current, startSlot, calendar)[0]! : randomDevice(next, current, startSlot, calendar, options.random ?? Math.random))
    try {
      next = readOnly ? showOnly(next, current, device, startSlot) : setTaskRun(next, task.id, device, startSlot, current.baseSlots, calendar)
      booked.push(task.id)
    } catch (error) {
      if (!(error instanceof PlanningError)) throw error
      failed.push({ id: task.id, reason: error.message })
    }
  }
  // Every dated task belongs in the monitoring plan, booked now or earlier.
  const dated = next.tasks.filter(t => t.status !== 'cancelled' && t.segments.length && (!wanted || wanted.has(t.id)))
  const missing = dated.filter(t => !next.monitorPlan?.tasks.some(p => p.id === t.id)).map(t => t.id)
  const toSync = [...new Set([...booked, ...missing])]
  if (toSync.length) next = next.monitorPlan ? syncToPlan(next, toSync) : publishPlan(next)
  return { state: next, booked, failed }
}

/** Gives a started or finished task its slots for display, without touching its status or anything else. */
function showOnly(state: PlanningState, task: TestTask, device: string, startSlot: number): PlanningState {
  const placed: TestTask = { ...withSegments(task, device, normalizeSegments([{ start: startSlot, end: startSlot + task.baseSlots }])), arranged: true }
  return { ...state, tasks: state.tasks.map(t => t.id === task.id ? placed : t) }
}

/** The devices free for the task's working time from `startSlot`, in catalog order; every device when none is free. */
function freeDevices(state: PlanningState, task: TestTask, startSlot: number, calendar: Calendar): string[] {
  const end = startSlot + task.baseSlots
  const busy = (device: string) => state.tasks.some(t => t.id !== task.id && t.equipment === device && t.status !== 'cancelled' && t.segments.some(s => s.start < end && s.end > startSlot))
  const free = calendar.catalog.filter(device => !busy(device))
  return free.length ? free : [...calendar.catalog]
}
const randomDevice = (state: PlanningState, task: TestTask, startSlot: number, calendar: Calendar, random: () => number): string => {
  const pool = freeDevices(state, task, startSlot, calendar)
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!
}

/** The board's tasks that Save would book but that have no device yet (so Save asks whether to give them random ones). */
export function tasksWithoutDevice(state: PlanningState, ids: string[], calendar: Calendar = DEMO_CALENDAR): TestTask[] {
  const wanted = new Set(ids)
  return state.tasks.filter(t => wanted.has(t.id) && t.status !== 'cancelled' && isScheduleEditable(t) && laneDate(t) != null
    && !(t.equipment && calendar.catalog.includes(t.equipment)))
}
