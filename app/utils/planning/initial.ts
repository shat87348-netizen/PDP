import type { PlanningState } from '../../types/planning.ts'
import { DEFAULT_STRATEGY } from './strategy.ts'
import { COLUMN_SCALE } from '../layout.ts'
import { DEMO_SATELLITES } from './satellites.ts'

export const STORAGE_KEY = 'task-planning:v8'

export const initialState = (): PlanningState => ({
  version: 8,
  strategy: { ...DEFAULT_STRATEGY },
  overtimeEnabled: false,
  satellites: DEMO_SATELLITES.map(item => ({ ...item })),
  tasks: [],
  monitorPlan: null,
  monitorRuns: {},
  layout: { board: {}, monitor: {} }
})

export function isPlanningState(value: unknown): value is PlanningState {
  const state = value as PlanningState | null
  return !!state && state.version === 8 && Array.isArray(state.satellites) && Array.isArray(state.tasks) && !!state.strategy
}

/**
 * Repairs saved data on load: fills in strategy settings added later (the task interval), and drops date columns saved at the
 * largest width allowed. Those came from a resize drag whose release was missed (it kept widening the column with every mouse
 * move until the limit), not from a choice, so the column goes back to the chart's width.
 */
export function upgradeState(state: PlanningState): PlanningState {
  const strategy = { ...DEFAULT_STRATEGY, ...state.strategy }
  const plan = state.monitorPlan
  const chartColumns = state.layout.chartColumns && Object.fromEntries(Object.entries(state.layout.chartColumns)
    .map(([chart, dates]) => [chart, Object.fromEntries(Object.entries(dates).filter(([, scale]) => !(scale >= COLUMN_SCALE.max)))] as const)
    .filter(([, dates]) => Object.keys(dates).length))
  return {
    ...state, strategy, monitorPlan: plan && { ...plan, strategy: { ...DEFAULT_STRATEGY, ...plan.strategy } },
    layout: chartColumns ? { ...state.layout, chartColumns } : state.layout
  }
}
