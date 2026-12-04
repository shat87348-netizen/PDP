import type { Feedback, LineAction, PlanningState, TestTask } from '../../app/types/planning.ts'
import { TASK_STATUSES } from '../../app/types/planning.ts'
import { DEMO_CALENDAR } from '../../app/utils/planning/calendar.ts'
import { PlanningError } from '../../app/utils/planning/errors.ts'
import { updateRelations } from '../../app/utils/planning/arrange.ts'
import { segmentsFromDto, slotToIso, taskToDto, type PlanDto, type TaskDto } from '../../app/utils/planning/apiMapping.ts'
import { ACTION_LABELS, applyFeedback, controlExecution, executionLines } from '../../app/utils/planning/execution.ts'
import { normalizeFeedback } from '../../app/utils/planning/feedback.ts'
import { applyStrategy, strategyImpact, type StrategyInput } from '../../app/utils/planning/settings.ts'
import { createTask } from '../../app/utils/planning/tasks.ts'
import { isValidDate } from '../../app/utils/planning/time.ts'
import { publishPlan, setTaskSegments } from '../../app/utils/planning/workbench.ts'
import { ApiError, badRequest, conflict, notFound, ruleViolation } from './apiError.ts'
import { createMockStore, type MockStore } from './mockStore.ts'

/**
 * The simulated API. Every function takes the store and returns `{ status, body }` (or throws ApiError); the Nitro
 * routes are thin adapters around them, and the same functions generate the documentation examples. Business rules
 * are the application's own (app/utils/planning), so the simulation behaves like the real system should.
 */
export interface ApiResult { status: number, body: unknown, headers?: Record<string, string> }
const ok = (body: unknown, status = 200, headers?: Record<string, string>): ApiResult => ({ status, body, headers })

/** Runs `fn`; domain rule failures become 422, everything else is left to propagate. */
function rules<T>(fn: () => T, code = 'RULE_VIOLATION'): T {
  try { return fn() } catch (error) {
    if (error instanceof PlanningError) throw ruleViolation(error.message, code)
    throw error
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function body(v: unknown): Record<string, unknown> {
  if (!isObject(v)) throw badRequest('The request body must be a JSON object')
  return v
}
function text(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw badRequest(`${field} is required`, field)
  return v
}
function version(v: unknown, field = 'expectedVersion'): number {
  if (!Number.isInteger(v) || (v as number) < 0) throw badRequest(`${field} must be a non-negative integer`, field)
  return v as number
}

/** Applies a new state and bumps the version of every task that changed or was added. */
function commit(store: MockStore, next: PlanningState): void {
  const before = new Map(store.state.tasks.map(t => [t.id, JSON.stringify(t)]))
  for (const task of next.tasks) {
    if (before.get(task.id) !== JSON.stringify(task)) store.versions.set(task.id, (store.versions.get(task.id) ?? 0) + 1)
  }
  store.state = next
}

const dto = (store: MockStore, task: TestTask): TaskDto => taskToDto(task, store.versions.get(task.id) ?? 1)
function findTask(store: MockStore, id: string): TestTask {
  const task = store.state.tasks.find(t => t.id === id)
  if (!task) throw notFound(`Task ${id}`)
  return task
}
function checkVersion(store: MockStore, id: string, expected: number): void {
  const current = store.versions.get(id) ?? 1
  if (current !== expected) throw conflict(`Task ${id} was changed by someone else (current version ${current}, you sent ${expected}). Reload it and try again.`, { currentVersion: current })
}

// ---- Reference data ----------------------------------------------------------------------------------------------

export const listSatellites = (store: MockStore): ApiResult => ok(store.state.satellites.map(s => ({ ...s })))

export function getCalendar(store: MockStore): ApiResult {
  return ok({
    timeZone: 'Asia/Singapore',
    utcOffset: '+08:00',
    weekendDays: ['Saturday', 'Sunday'],
    holidays: [...DEMO_CALENDAR.holidays].sort().map(date => ({ date, name: 'Public holiday' })),
    defaultWorkingHours: { start: store.state.strategy.workStart, end: store.state.strategy.workEnd }
  })
}

export function listEquipment(store: MockStore): ApiResult {
  const pool = new Set(DEMO_CALENDAR.equipment)
  return ok(DEMO_CALENDAR.catalog.map((name) => {
    const inMaintenance = DEMO_CALENDAR.maintenance.some(m => m.equipment === name && store.today >= m.from && store.today <= m.to)
    const busy = store.state.tasks.filter(t => t.equipment === name && t.status !== 'cancelled' && t.segments.some(s => slotToIso(s.start).startsWith(store.today)))
    return { id: name, name, inAutoAllocationPool: pool.has(name), status: inMaintenance ? 'maintenance' : 'available', bookedToday: busy.map(t => t.id) }
  }))
}

export function listMaintenance(store: MockStore, query: Record<string, unknown>): ApiResult {
  const { from, to } = query
  if (from !== undefined && !isValidDate(from)) throw badRequest('from must be a date (YYYY-MM-DD)', 'from')
  if (to !== undefined && !isValidDate(to)) throw badRequest('to must be a date (YYYY-MM-DD)', 'to')
  void store
  return ok(DEMO_CALENDAR.maintenance
    .filter(m => (from === undefined || m.to >= (from as string)) && (to === undefined || m.from <= (to as string)))
    .map(m => ({ ...m })))
}

// ---- Strategy ----------------------------------------------------------------------------------------------------

export const getStrategy = (store: MockStore): ApiResult => ok({ ...store.state.strategy })

export function putStrategy(store: MockStore, input: unknown): ApiResult {
  const b = body(input)
  const strategy: StrategyInput = {
    nodeOverdueDays: b.nodeOverdueDays as number, taskBufferDays: b.taskBufferDays as number,
    skipHolidays: b.skipHolidays as boolean, workStart: b.workStart as string, workEnd: b.workEnd as string,
    taskIntervalMinutes: (b.taskIntervalMinutes ?? store.state.strategy.taskIntervalMinutes) as number
  }
  const impact = rules(() => strategyImpact(store.state, strategy))
  commit(store, rules(() => applyStrategy(store.state, strategy)))
  return ok({ strategy: { ...store.state.strategy }, impact })
}

// ---- Tasks -------------------------------------------------------------------------------------------------------

export function listTasks(store: MockStore, query: Record<string, unknown>): ApiResult {
  const { satelliteId, status } = query
  if (status !== undefined && !TASK_STATUSES.includes(status as TestTask['status'])) throw badRequest(`status must be one of ${TASK_STATUSES.join(', ')}`, 'status')
  return ok(store.state.tasks
    .filter(t => (satelliteId === undefined || t.satelliteId === satelliteId) && (status === undefined || t.status === status))
    .map(t => dto(store, t)))
}

export const getTask = (store: MockStore, id: string): ApiResult => ok(dto(store, findTask(store, id)))

export function postTask(store: MockStore, input: unknown, now = new Date()): ApiResult {
  const b = body(input)
  text(b.satelliteId, 'satelliteId'); text(b.name, 'name')
  if (!Number.isInteger(b.plannedHours)) throw badRequest('plannedHours must be a whole number', 'plannedHours')
  const result = rules(() => createTask(store.state, { satelliteId: b.satelliteId as string, name: b.name as string, plannedHours: b.plannedHours as number }, now))
  commit(store, result.state)
  return ok(dto(store, findTask(store, result.task.id)), 201, { Location: `/api/tasks/${result.task.id}` })
}

export function putRelations(store: MockStore, id: string, input: unknown): ApiResult {
  const b = body(input)
  const expected = version(b.expectedVersion)
  if (!Array.isArray(b.predecessors) || b.predecessors.some(p => typeof p !== 'string')) throw badRequest('predecessors must be an array of task IDs (empty means none)', 'predecessors')
  findTask(store, id)
  checkVersion(store, id, expected)
  commit(store, rules(() => updateRelations(store.state, id, b.predecessors as string[])))
  return ok(dto(store, findTask(store, id)))
}

export function putSchedule(store: MockStore, id: string, input: unknown): ApiResult {
  const b = body(input)
  const expected = version(b.expectedVersion)
  const equipment = text(b.equipment, 'equipment')
  findTask(store, id)
  checkVersion(store, id, expected)
  const segments = rules(() => segmentsFromDto(b.segments))
  commit(store, rules(() => setTaskSegments(store.state, id, equipment, segments)))
  return ok(dto(store, findTask(store, id)))
}

// ---- Published plan ----------------------------------------------------------------------------------------------

function planDto(store: MockStore): PlanDto {
  const plan = store.state.monitorPlan!
  return {
    version: plan.version, savedAt: plan.savedAt, strategy: { ...plan.strategy }, satellites: plan.satellites.map(s => ({ ...s })),
    tasks: plan.tasks.map(t => taskToDto(t, store.versions.get(t.id) ?? 1))
  }
}

export function getPublishedPlan(store: MockStore): ApiResult {
  if (!store.state.monitorPlan) throw new ApiError(404, 'NO_PUBLISHED_PLAN', 'No plan has been published yet')
  return ok(planDto(store))
}

/** "Complete" in the workbench: publish the current schedule for monitoring. `baseVersion` is the version you saw (0 = none). */
export function postPublishedPlan(store: MockStore, input: unknown, now = new Date()): ApiResult {
  const b = body(input)
  const base = version(b.baseVersion, 'baseVersion')
  const current = store.state.monitorPlan?.version ?? 0
  if (base !== current) throw new ApiError(409, 'VERSION_CONFLICT', `The published plan is at version ${current}, not ${base}. Reload and try again.`, { currentVersion: current })
  commit(store, publishPlan(store.state, now))
  return ok(planDto(store), 201)
}

// ---- Execution ---------------------------------------------------------------------------------------------------

export function listLines(store: MockStore): ApiResult {
  const plan = store.state.monitorPlan
  return ok(plan ? executionLines(plan, store.state.monitorRuns, store.today).map(l => ({
    runId: l.runId, day: l.day, headTaskId: l.headTaskId, taskIds: l.taskIds, state: l.state, allowedActions: l.actions
  })) : [])
}

const ACTIONS = Object.keys(ACTION_LABELS) as LineAction[]

/** Start / stop / continue / end a line. The simulated execution system accepts what the rules allow and rejects the rest. */
export function postCommand(store: MockStore, runId: string, input: unknown, now = new Date()): ApiResult {
  const b = body(input)
  if (!ACTIONS.includes(b.action as LineAction)) throw badRequest(`action must be one of ${ACTIONS.join(', ')}`, 'action')
  const plan = store.state.monitorPlan
  if (!plan) throw new ApiError(409, 'NO_PUBLISHED_PLAN', 'Publish the plan before operating lines')
  const line = executionLines(plan, store.state.monitorRuns, store.today).find(l => l.runId === runId)
  if (!line) throw notFound(`Execution line ${runId}`)
  const next = rules(() => controlExecution(store.state, line.headTaskId, b.action as LineAction, store.today, now.toISOString()), 'COMMAND_REJECTED')
  commit(store, next)
  const after = executionLines(store.state.monitorPlan!, store.state.monitorRuns, store.today).find(l => l.headTaskId === line.headTaskId)!
  return ok({
    accepted: true, runId: after.runId, action: b.action, state: after.state, allowedActions: after.actions,
    tasks: after.taskIds.map(id => ({ id, status: findTask(store, id).status })), ackedAt: now.toISOString()
  })
}

// ---- Downstream feedback -----------------------------------------------------------------------------------------

export function getFeedback(store: MockStore, query: Record<string, unknown>): ApiResult {
  const { taskId } = query
  if (typeof taskId !== 'string' || !taskId) throw badRequest('taskId is required', 'taskId')
  const feedback = findTask(store, taskId).feedback
  if (!feedback) throw new ApiError(404, 'NO_FEEDBACK', `Task ${taskId} has no downstream report yet`)
  return ok(feedback satisfies Feedback)
}

/** The downstream system pushes a report. Stages always update; the reported task status follows the usual guards. */
export function postFeedback(store: MockStore, input: unknown): ApiResult {
  const b = body(input)
  const taskId = text(b.taskId, 'taskId')
  findTask(store, taskId)
  const report = rules(() => normalizeFeedback(b.report))
  commit(store, rules(() => applyFeedback(store.state, taskId, report)))
  return ok({ accepted: true, taskId, taskStatus: findTask(store, taskId).status })
}

// ---- Simulation control --------------------------------------------------------------------------------------------

export function resetMock(store: MockStore, input: unknown, now = new Date()): { result: ApiResult, store: MockStore } {
  const b = isObject(input) ? input : {}
  if (b.today !== undefined && !isValidDate(b.today)) throw badRequest('today must be a date (YYYY-MM-DD)', 'today')
  const fresh = createMockStore(b.today as string | undefined, now)
  return { store: fresh, result: ok({ reset: true, today: fresh.today, tasks: fresh.state.tasks.length }) }
}
