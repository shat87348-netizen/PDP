import type { PlanningState, Satellite, TestTask } from '../../types/planning.ts'
import { PlanningError } from './errors.ts'
import { hoursToSlots, slotsToHours } from './strategy.ts'
import { withSegments } from './segments.ts'
import { dateOf, dayOfSlot, isValidDate } from './time.ts'
import { assertTiming, parseClock, type TaskRole } from './timing.ts'

export const MAX_TASK_NAME = 100

export { PlanningError }

export interface NewTaskInput {
  satelliteId: string
  name: string
  /** Whole hours. */
  plannedHours: number | string
  /** A leaf of the backend's test specification, when the planner picked one. */
  testItemId?: string | null
  /**
   * How the task starts: a lead task needs `startTime` ("HH:mm"). A follow-on task (the default) may be given `predecessors` (other
   * tasks of the same satellite), but usually gets them later as lines drawn on the board.
   */
  role?: TaskRole
  startTime?: string | null
  predecessors?: string[]
  /** The date ("YYYY-MM-DD") of the board cell the test item was dropped on: the task's start date. */
  date?: string | null
}

export interface ValidNewTask { satellite: Satellite, name: string, hours: number, startTime: string | null, predecessors: string[], date: string | null }

export function validateNewTask(state: PlanningState, input: NewTaskInput): ValidNewTask {
  const satellite = state.satellites.find(item => item.id === input.satelliteId)
  if (!satellite) throw new PlanningError('Select a valid satellite')
  const name = String(input.name ?? '').trim()
  if (!name) throw new PlanningError('Enter a task name')
  if (name.length > MAX_TASK_NAME) throw new PlanningError(`The task name must be at most ${MAX_TASK_NAME} characters`)
  const raw = input.plannedHours
  const hours = Number(raw)
  if (raw === '' || raw == null || !Number.isInteger(hours) || hours < 1) {
    throw new PlanningError('Planned hours must be a whole number greater than 0')
  }
  const lead = input.role !== 'follower'
  const startTime = lead && input.startTime ? String(input.startTime) : null // a follow-on task has no time of its own
  if (startTime != null && parseClock(startTime) == null) throw new PlanningError('Enter the start time as HH:mm (for example 09:30)')
  const predecessors = lead ? [] : [...new Set(input.predecessors ?? [])]
  const candidates = new Set(state.tasks.filter(t => t.satelliteId === satellite.id && t.status !== 'cancelled').map(t => t.id))
  if (predecessors.some(id => !candidates.has(id))) throw new PlanningError('Prerequisites must be other active tasks of the same satellite')
  if (lead && input.role === 'lead') assertTiming({ name, predecessors, startTime }, 'lead')
  const date = input.date || null
  if (date != null && !isValidDate(date)) throw new PlanningError('Invalid date')
  return { satellite, name, hours, startTime, predecessors, date }
}

/** `<code>-<n>` where n is one more than the highest existing number for that satellite code. */
export function nextTaskId(state: PlanningState, satellite: Satellite): string {
  const prefix = `${satellite.code}-`
  const used = state.tasks
    .filter(task => task.id.startsWith(prefix))
    .map(task => Number(task.id.slice(prefix.length)))
    .filter(Number.isInteger)
  return `${prefix}${Math.max(0, ...used) + 1}`
}

/** Pure: returns the next state and the created task. */
export function createTask(state: PlanningState, input: NewTaskInput, now = new Date()): { state: PlanningState, task: TestTask } {
  const { satellite, name, hours, startTime, predecessors, date } = validateNewTask(state, input)
  const task: TestTask = {
    id: nextTaskId(state, satellite),
    satelliteId: satellite.id,
    name,
    plannedHours: hours,
    baseSlots: hoursToSlots(hours),
    durationSlots: hoursToSlots(hours),
    predecessors,
    relationsConfigured: !!input.role,
    status: 'pending_arrangement',
    arranged: false,
    requestedDate: date,
    equipment: null,
    segments: [],
    startSlot: null,
    endSlot: null,
    planningIssue: null,
    feedback: null,
    executionLineId: null,
    executionLineState: null,
    monitorLineId: null,
    repeatOf: null,
    milestone: null,
    testItemId: input.testItemId ?? null,
    startTime,
    createdAt: now.toISOString()
  }
  return { state: { ...state, tasks: [...state.tasks, task] }, task }
}

export const taskHours = (task: TestTask): number => slotsToHours(task.durationSlots)

export function countByStatus(tasks: TestTask[]): Array<[TestTask['status'], number]> {
  const counts = new Map<TestTask['status'], number>()
  for (const task of tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1)
  return [...counts.entries()]
}

/** Where a task has time on `date` (a day of a multi-day task). */
export const segmentsOn = (task: Pick<TestTask, 'segments'>, date: string): number => task.segments.filter(seg => dateOf(dayOfSlot(seg.start)) === date).length

/** What deleting a task removes besides itself: its saved block positions, its place in the published plan and in other tasks' prerequisites. */
function without(state: PlanningState, taskId: string): PlanningState {
  const { [taskId]: _board, ...board } = state.layout.board
  const monitor = Object.fromEntries(Object.entries(state.layout.monitor).filter(([key]) => !key.startsWith(`${taskId}:`)))
  const unlink = (list: TestTask[]) => list.filter(t => t.id !== taskId).map(t => t.predecessors.includes(taskId) ? { ...t, predecessors: t.predecessors.filter(p => p !== taskId) } : t)
  return {
    ...state,
    tasks: unlink(state.tasks),
    layout: { ...state.layout, board, monitor },
    monitorPlan: state.monitorPlan && { ...state.monitorPlan, tasks: unlink(state.monitorPlan.tasks) }
  }
}

/**
 * Remove a task, whatever its status (the backend decides whether it may go). Its saved block positions go with it, it leaves
 * the published plan, and tasks that listed it as a prerequisite simply stop waiting for it.
 */
export function deleteTask(state: PlanningState, taskId: string): PlanningState {
  if (!state.tasks.some(t => t.id === taskId)) throw new PlanningError(`Task ${taskId} does not exist`)
  return without(state, taskId)
}

/**
 * Remove only the time a multi-day task has on `date`: its other days (and the links between them) stay. When that was its
 * only day the whole task is removed.
 */
export function deleteTaskDay(state: PlanningState, taskId: string, date: string): PlanningState {
  const task = state.tasks.find(t => t.id === taskId)
  if (!task) throw new PlanningError(`Task ${taskId} does not exist`)
  if (!segmentsOn(task, date)) throw new PlanningError(`${taskId} has no time on ${date}`)
  const remaining = task.segments.filter(seg => dateOf(dayOfSlot(seg.start)) !== date)
  if (!remaining.length) return without(state, taskId)
  const trim = (list: TestTask[]) => list.map(t => t.id === taskId ? withSegments(t, t.equipment, remaining) : t)
  const monitor = Object.fromEntries(Object.entries(state.layout.monitor).filter(([key]) => !key.startsWith(`${taskId}:${date}`)))
  return {
    ...state,
    tasks: trim(state.tasks),
    layout: { ...state.layout, monitor },
    monitorPlan: state.monitorPlan && { ...state.monitorPlan, tasks: trim(state.monitorPlan.tasks) }
  }
}
