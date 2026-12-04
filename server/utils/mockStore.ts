import type { PlanningState } from '../../app/types/planning.ts'
import { initialState } from '../../app/utils/planning/initial.ts'
import { createTask } from '../../app/utils/planning/tasks.ts'
import { completeArrangement, updateRelations } from '../../app/utils/planning/arrange.ts'
import { applyFeedback, controlExecution } from '../../app/utils/planning/execution.ts'
import { demoFeedback } from '../../app/utils/planning/feedback.ts'
import { publishPlan, setMilestone } from '../../app/utils/planning/workbench.ts'
import { addDays, todayDate } from '../../app/utils/planning/time.ts'

/** The simulated backend: one in-memory plan, seeded with realistic data, reset on server restart or POST /api/_mock/reset. */
export interface MockStore {
  state: PlanningState
  /** Plant-local "today" the mock treats as the current date. */
  today: string
  /** Optimistic-concurrency token per task. */
  versions: Map<string, number>
}

/**
 * A believable plan around `today`: satellite A has a chain A-1 -> A-2 -> A-3 (plus one task still waiting to be arranged); satellite B has B-1 -> B-2. A-1 is running (with stage feedback) and B-1 has failed, when today is a
 * working day; on a weekend the lines simply start on the next working day and stay idle.
 */
export function seedState(today: string, now: Date): PlanningState {
  let state = initialState()
  const add = (satelliteId: string, name: string, plannedHours: number) => { state = createTask(state, { satelliteId, name, plannedHours }, now).state }
  add('sat-a', 'Thermal vacuum test', 18)
  add('sat-a', 'Vibration test', 9)
  add('sat-a', 'EMC test', 9)
  const relate = (links: Array<[string, string[]]>) => { for (const [id, preds] of links) state = updateRelations(state, id, preds) }
  relate([['A-1', []], ['A-2', ['A-1']], ['A-3', ['A-2']]])
  state = completeArrangement(state, 'sat-a', today).state
  add('sat-a', 'Solar array deployment', 9) // added after the arrangement, so it is still waiting to be arranged (A-4)
  add('sat-b', 'Antenna deployment', 18)
  add('sat-b', 'RF link verification', 9)
  relate([['B-1', []], ['B-2', ['B-1']]])
  state = completeArrangement(state, 'sat-b', today).state
  state = setMilestone(state, 'A-3', addDays(today, 14))
  state = publishPlan(state, now)
  const at = now.toISOString()
  try {
    state = controlExecution(state, 'A-1', 'start', today, at)
    state = applyFeedback(state, 'A-1', { ...demoFeedback({ status: 'running' }, at)!, source: 'Downstream execution system', receivedAt: at })
    state = controlExecution(state, 'B-1', 'start', today, at)
    const failed = demoFeedback({ status: 'failed' }, at)!
    state = applyFeedback(state, 'B-1', { ...failed, source: 'Downstream execution system', receivedAt: at, taskStatus: 'failed' })
  } catch { /* today is not a working day: nothing is running yet */ }
  return state
}

export function createMockStore(today = todayDate(), now = new Date()): MockStore {
  const state = seedState(today, now)
  return { state, today, versions: new Map(state.tasks.map(t => [t.id, 1])) }
}

let current: MockStore | null = null
export const getMockStore = (): MockStore => (current ??= createMockStore())
export const resetMockStore = (today?: string, now?: Date): MockStore => (current = createMockStore(today, now))
