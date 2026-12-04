import type { PlanningState, TestTask } from '../../types/planning.ts'
import { laneDate, updateRelations } from './arrange.ts'
import { PlanningError } from './errors.ts'
import { dateOf, dayIndex } from './time.ts'

/**
 * When a task starts. A sequence of tasks is a chain of prerequisites:
 * - the **lead** task (no prerequisites) has an absolute start time of day, on its date;
 * - a **follow-on** task (one or more prerequisites) has no absolute time: it starts the strategy's interval after the last of its
 *   prerequisites ends. If the previous task ends at 12:00 and the interval is 15 minutes, it starts at 12:15. This is computed
 *   every time, so moving or lengthening a task moves everything after it.
 * Times are plant-local minutes since 1970-01-01 00:00. A task lasts its planned hours.
 *
 * The role follows from the task itself: a task with a start time and no prerequisites is a lead task; every other task is a
 * follow-on task. New tasks are follow-on tasks by default and get their prerequisites as lines drawn on the board afterwards, so a
 * follow-on task may have no line for a while: it then has no time, and saving the arrangement is refused until it has one.
 */
export type TaskRole = 'lead' | 'follower'

export const MINUTES_PER_DAY = 1440

export const roleOf = (task: Pick<TestTask, 'predecessors' | 'startTime'>): TaskRole =>
  !task.predecessors.length && parseClock(task.startTime) != null ? 'lead' : 'follower'

/** "HH:mm" (any minute) -> minutes into the day, or null. */
export function parseClock(value: unknown): number | null {
  const m = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

export const clockOf = (minutes: number): string => {
  const within = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return `${String(Math.floor(within / 60)).padStart(2, '0')}:${String(within % 60).padStart(2, '0')}`
}
export const dateOfMinute = (minutes: number): string => dateOf(Math.floor(minutes / MINUTES_PER_DAY))

export interface TaskTime {
  role: TaskRole
  /** Start and end in minutes, or null when they cannot be known yet (see `missing`). */
  start: number | null
  end: number | null
  /**
   * Why there is no time: `date` (the lead task has no date yet), `link` (a follow-on task has no line from a prerequisite yet),
   * `prerequisite` (a prerequisite has no time yet), or `cycle`.
   */
  missing: 'date' | 'link' | 'prerequisite' | 'cycle' | null
}

/**
 * The interval of the line from a prerequisite into `task`: the task's own when one was set, else the strategy's. The backend keeps
 * one interval per task, so every line into a task has the same interval.
 */
export const linkInterval = (task: Pick<TestTask, 'intervalMinutes'>, _predecessorId: string, defaultMinutes: number): number =>
  task.intervalMinutes ?? defaultMinutes

/**
 * The start and end of every task. A follow-on task is expected to start at the latest (end of a prerequisite + the interval of
 * that line). Durations are estimates, so these are expected times, worked out again whenever anything before them changes.
 */
export function taskTimes(tasks: TestTask[], intervalMinutes: number): Map<string, TaskTime> {
  const byId = new Map(tasks.map(t => [t.id, t]))
  const out = new Map<string, TaskTime>()
  const visiting = new Set<string>()
  const visit = (task: TestTask): TaskTime => {
    const done = out.get(task.id)
    if (done) return done
    const role = roleOf(task)
    if (visiting.has(task.id)) return { role, start: null, end: null, missing: 'cycle' }
    visiting.add(task.id)
    let result: TaskTime
    const length = task.baseSlots * 30 // the planned working time (30-minute slots), set when the task was created or edited
    if (role === 'lead') {
      const date = laneDate(task)
      const time = parseClock(task.startTime)!
      if (!date) result = { role, start: null, end: null, missing: 'date' }
      else {
        const start = dayIndex(date) * MINUTES_PER_DAY + time
        result = { role, start, end: start + length, missing: null }
      }
    } else if (!task.predecessors.length) {
      result = { role, start: null, end: null, missing: 'link' }
    } else {
      const ends = task.predecessors.map((id) => { const pred = byId.get(id); return pred ? { id, time: visit(pred) } : null })
      if (ends.some(e => e?.time.missing === 'cycle')) result = { role, start: null, end: null, missing: 'cycle' }
      else if (ends.some(e => e?.time.end == null)) result = { role, start: null, end: null, missing: 'prerequisite' }
      else {
        const start = Math.max(...ends.map(e => e!.time.end! + linkInterval(task, e!.id, intervalMinutes)))
        result = { role, start, end: start + length, missing: null }
      }
    }
    visiting.delete(task.id)
    out.set(task.id, result)
    return result
  }
  for (const task of tasks) visit(task)
  return out
}

/**
 * The check made when a task's start is saved and before the arrangement is completed: a lead task must have an absolute start
 * time, and a follow-on task must have a prerequisite (the line it follows). `role` is what the planner chose; without it, the
 * task's own role (see roleOf). Returns the problem (an i18n pattern with `{name}`), or null.
 */
export function timingError(task: Pick<TestTask, 'predecessors' | 'startTime'>, role: TaskRole = roleOf(task)): string | null {
  if (role === 'follower') return task.predecessors.length ? null : 'Follow-on task {name} needs a prerequisite: draw a line to it from the task it follows'
  if (task.predecessors.length) return 'The first task of a sequence has no prerequisites'
  return parseClock(task.startTime) == null ? 'Task {name} starts a sequence, so it needs a start time' : null
}

/** Throws the timing problem of a task as a PlanningError naming it. */
export function assertTiming(task: Pick<TestTask, 'name' | 'predecessors' | 'startTime'>, role?: TaskRole): void {
  const problem = timingError(task, role)
  if (problem) throw new PlanningError(problem.replace('{name}', task.name))
}

export interface TimingInput { role: TaskRole, startTime: string | null, predecessors: string[] }

/**
 * Save how a task starts: a lead task gets its start time and loses any prerequisites; a follow-on task gets its prerequisites and
 * loses its start time (it has none of its own). Checked first: nothing changes if the input breaks the rule.
 */
export function setTiming(state: PlanningState, taskId: string, input: TimingInput): PlanningState {
  const task = state.tasks.find(t => t.id === taskId)
  if (!task) throw new PlanningError(`Task ${taskId} does not exist`)
  const lead = input.role === 'lead'
  const startTime = lead ? (input.startTime || null) : null
  const predecessors = lead ? [] : input.predecessors
  assertTiming({ name: task.name, predecessors, startTime }, input.role)
  const next = updateRelations(state, taskId, predecessors)
  return { ...next, tasks: next.tasks.map(t => t.id === taskId ? { ...t, startTime } : t) }
}

/** The tasks (of one satellite, or all) that break the timing rule, for checks before a save of the whole plan. */
export function timingProblems(tasks: TestTask[]): Array<{ task: TestTask, problem: string }> {
  return tasks
    .filter(t => t.status !== 'cancelled')
    .map(task => ({ task, problem: timingError(task) }))
    .filter((x): x is { task: TestTask, problem: string } => x.problem != null)
}

/**
 * Set the interval of the lines into `taskId` (clicked on the line from `predecessorId`), in whole minutes (0-1440); null goes back
 * to the strategy's interval. Only what comes after the task moves.
 */
export function setLinkInterval(state: PlanningState, taskId: string, predecessorId: string, minutes: number | string | null): PlanningState {
  const task = state.tasks.find(t => t.id === taskId)
  if (!task) throw new PlanningError(`Task ${taskId} does not exist`)
  if (!task.predecessors.includes(predecessorId)) throw new PlanningError('There is no line between these tasks')
  let intervalMinutes: number | null = null
  if (minutes !== null && minutes !== '') {
    const n = Number(minutes)
    if (!Number.isInteger(n) || n < 0 || n > 1440) throw new PlanningError('The interval must be a whole number of 0–1440 minutes')
    intervalMinutes = n
  }
  return { ...state, tasks: state.tasks.map(t => t.id === taskId ? { ...t, intervalMinutes } : t) }
}

/** Set a task's planned duration in whole hours (the backend's `duration`); its planned working time follows. */
export function setPlannedHours(state: PlanningState, taskId: string, hours: number): PlanningState {
  if (!Number.isInteger(hours) || hours < 1) throw new PlanningError('Planned hours must be a whole number greater than 0')
  return { ...state, tasks: state.tasks.map(t => t.id === taskId ? { ...t, plannedHours: hours } : t) }
}
