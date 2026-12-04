import type { PlanningState, Strategy } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { overtimeSlotCount } from './segments.ts'
import { parseTimeToSlot } from './strategy.ts'
import { blocking, validateTasks } from './validate.ts'

export interface StrategyInput {
  nodeOverdueDays: number | string
  taskBufferDays: number | string
  skipHolidays: boolean
  workStart: string
  workEnd: string
  taskIntervalMinutes: number | string
}

const wholeNumber = (value: unknown, min: number, max: number, message: string): number => {
  const n = Number(value)
  if (value === '' || value == null || !Number.isInteger(n) || n < min || n > max) throw new PlanningError(message)
  return n
}

/** Validates the form values. Nothing is clamped or defaulted: an invalid value is an error the user can fix. */
export function parseStrategy(input: StrategyInput): Strategy {
  const nodeOverdueDays = wholeNumber(input.nodeOverdueDays, 1, 30, 'The milestone threshold must be a whole number of 1–30 days')
  const taskBufferDays = wholeNumber(input.taskBufferDays, 0, 30, 'The preparation buffer must be a whole number of 0–30 days')
  const start = parseTimeToSlot(input.workStart)
  const end = parseTimeToSlot(input.workEnd)
  if (start == null || end == null) throw new PlanningError('Working hours use 30-minute steps (for example 09:00 or 17:30)')
  if (end <= start) throw new PlanningError('The end of working hours must be after the start')
  if (typeof input.skipHolidays !== 'boolean') throw new PlanningError('Choose whether holidays are skipped')
  const taskIntervalMinutes = wholeNumber(input.taskIntervalMinutes, 0, 1440, 'The task interval must be a whole number of 0–1440 minutes')
  return { nodeOverdueDays, taskBufferDays, skipHolidays: input.skipHolidays, workStart: input.workStart, workEnd: input.workEnd, taskIntervalMinutes }
}

export interface StrategyImpact {
  /** Scheduled tasks that would have time outside the new working hours (it becomes overtime). */
  newOvertime: string[]
  blockingBefore: number
  blockingAfter: number
  /** The published monitoring plan was saved under a different strategy, so lines cannot start until Complete is used again. */
  needsRepublish: boolean
}

/** The state after applying `input`, without side effects. Throws PlanningError for invalid input. */
export function applyStrategy(state: PlanningState, input: StrategyInput, calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const strategy = parseStrategy(input)
  // A task's duration is in hours, so changing the working hours never changes how long a task takes (only where it fits).
  const next: PlanningState = { ...state, strategy }
  const overtime = next.tasks.some(t => t.status !== 'cancelled' && t.segments.length && overtimeSlotCount(t.segments, strategy, calendar) > 0)
  return { ...next, overtimeEnabled: next.overtimeEnabled || overtime }
}

export function strategyImpact(state: PlanningState, input: StrategyInput, calendar: Calendar = DEMO_CALENDAR): StrategyImpact {
  const next = applyStrategy(state, input, calendar)
  const had = (t: PlanningState['tasks'][number]) => t.status !== 'cancelled' && t.segments.length > 0 && overtimeSlotCount(t.segments, state.strategy, calendar) > 0
  const has = (t: PlanningState['tasks'][number]) => t.status !== 'cancelled' && t.segments.length > 0 && overtimeSlotCount(t.segments, next.strategy, calendar) > 0
  return {
    newOvertime: next.tasks.filter((t, i) => has(t) && !had(state.tasks[i]!)).map(t => t.id),
    blockingBefore: blocking(validateTasks(state.tasks, state.strategy, calendar)).length,
    blockingAfter: blocking(validateTasks(next.tasks, next.strategy, calendar)).length,
    needsRepublish: !!state.monitorPlan && JSON.stringify(state.monitorPlan.strategy) !== JSON.stringify(next.strategy)
  }
}
