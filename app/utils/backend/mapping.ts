import type { BoardPosition, LineAction, Satellite, Strategy, TaskStatus, TestTask } from '../../types/planning.ts'
import { PlanningError } from '../planning/errors.ts'
import { DEFAULT_STRATEGY, hoursToSlots, parseTimeToSlot } from '../planning/strategy.ts'
import { dateOf, dayOfSlot, isValidDate } from '../planning/time.ts'
import { roleOf } from '../planning/timing.ts'

/**
 * Adapters between the backend's contract (Apifox project 9042939, see docs/integration/backend-integration-analysis.md)
 * and the application's own models. Pure functions: no network, no framework.
 */

// ---- Envelope ---------------------------------------------------------------------------------------------------------

/**
 * A success with no body at all (the real tree answered this way at first) is passed on as `{ accepted: true }`, so it can be told
 * apart from a broken response. The server-side proxy does the same; a browser calling the backend directly gets the raw empty body.
 */
export function emptySuccess(status: number, data: unknown): unknown {
  return status >= 200 && status < 300 && (data === null || data === undefined || data === '') ? { accepted: true, status } : data
}

export class BackendError extends Error {
  code: number | null
  constructor(message: string, code: number | null = null) {
    super(message)
    this.code = code
  }
}

/** Codes treated as success. The backend does not document this; 0 and 200 are the usual conventions. */
export const SUCCESS_CODES: readonly number[] = [0, 200]

/** `{ data, code, msg }` -> `data`, or a BackendError carrying the backend's message. */
export function unwrap<T>(result: unknown): T {
  const r = result as { data?: unknown, code?: unknown, msg?: unknown } | null
  if (!r || typeof r !== 'object' || !('code' in r)) throw new BackendError('The backend sent a response in an unexpected shape')
  const code = typeof r.code === 'number' ? r.code : Number(r.code)
  if (!Number.isFinite(code) || !SUCCESS_CODES.includes(code)) throw new BackendError(typeof r.msg === 'string' && r.msg ? r.msg : `The backend refused the request (code ${String(r.code)})`, Number.isFinite(code) ? code : null)
  return r.data as T
}

// ---- Satellites -------------------------------------------------------------------------------------------------------

export interface BackendSatellite { id: string, satCode?: string, code?: string, satName: string, series?: string, serviceAddress?: string }

/**
 * The backend has two code fields (`satCode`, `code`). `code` is used for the short task-ID prefix when it exists,
 * otherwise `satCode`. Open question for the backend team.
 */
export function satelliteFromBackend(dto: BackendSatellite): Satellite {
  const id = String(dto?.id ?? '').trim()
  const name = String(dto?.satName ?? '').trim()
  const code = String(dto?.code || dto?.satCode || '').trim()
  if (!id || !name || !code) throw new BackendError('A satellite from the backend is missing its id, name or code')
  return { id, code, name }
}

// ---- Strategy (GlobalConfig) ------------------------------------------------------------------------------------------

/** `timeInterval` (added 2026-12-02, no description in Apifox) is read as seconds: the live backend's 900 is the 15 minutes asked for. */
export interface BackendGlobalConfig { id?: number, nodeOverdue: number, taskBuffer: number, skipHolidays: boolean, workStartTime: string, workEndTime: string, timeInterval?: number | null }

/** The global `timeInterval` in seconds -> whole minutes. */
export function intervalFromBackend(value: unknown): number {
  const seconds = Number(value)
  if (!Number.isInteger(seconds) || seconds < 0 || seconds % 60 !== 0 || seconds > 86_400) throw new BackendError(`Not a usable task interval: ${String(value)}`)
  return seconds / 60
}

/** "09:00", "09:00:00" or "09:00:00.000000000" -> "09:00". Only whole 30-minute times are valid in the planner. */
export function timeFromBackend(value: unknown): string {
  const m = typeof value === 'string' ? /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(value) : null
  if (!m || Number(m[3] ?? 0) !== 0) throw new BackendError(`Not a usable time of day: ${String(value)}`)
  const hhmm = `${m[1]}:${m[2]}`
  if (parseTimeToSlot(hhmm) == null) throw new BackendError(`Working hours must be on a 30-minute step, got ${hhmm}`)
  return hhmm
}

/**
 * The backend's configuration as a strategy. A setting the backend has never stored (null) takes the app's default, so a
 * fresh backend still works; a value that is present but unusable is an error. Saving the strategy then writes all of it.
 */
export function strategyFromBackend(dto: BackendGlobalConfig): Strategy {
  const unset = (value: unknown) => value === null || value === undefined || value === ''
  const number = (value: unknown, fallback: number) => unset(value) ? fallback : Number(value)
  return {
    nodeOverdueDays: number(dto.nodeOverdue, DEFAULT_STRATEGY.nodeOverdueDays),
    taskBufferDays: number(dto.taskBuffer, DEFAULT_STRATEGY.taskBufferDays),
    skipHolidays: unset(dto.skipHolidays) ? DEFAULT_STRATEGY.skipHolidays : Boolean(dto.skipHolidays),
    workStart: unset(dto.workStartTime) ? DEFAULT_STRATEGY.workStart : timeFromBackend(dto.workStartTime),
    workEnd: unset(dto.workEndTime) ? DEFAULT_STRATEGY.workEnd : timeFromBackend(dto.workEndTime),
    taskIntervalMinutes: unset(dto.timeInterval) ? DEFAULT_STRATEGY.taskIntervalMinutes : intervalFromBackend(dto.timeInterval)
  }
}

export const strategyToBackend = (strategy: Strategy, id?: number): BackendGlobalConfig => ({
  ...(id === undefined ? {} : { id }),
  nodeOverdue: strategy.nodeOverdueDays, taskBuffer: strategy.taskBufferDays, skipHolidays: strategy.skipHolidays,
  workStartTime: `${strategy.workStart}:00`, workEndTime: `${strategy.workEnd}:00`, timeInterval: strategy.taskIntervalMinutes * 60
})

// ---- Tasks ------------------------------------------------------------------------------------------------------------

export interface BackendTask {
  id: string, satId: string, testItemId?: string | null, name: string, startDate?: string | null, duration: number
  /** Start time of day ("HH:mm:ss") of a task that begins a sequence; null for a follow-on task. Added 2026-12-02. */
  startTime?: string | null
  /** Seconds between the end of a prerequisite and this task's start; null for the global interval. Unit assumed (as GlobalConfig). */
  timeInterval?: number | null
  /** Seen on the real backend but not in its documentation: the task's run state, and its prerequisites (ids or task objects). */
  state?: unknown, predecessorTasks?: unknown
}
export interface BackendTaskDto extends BackendTask { predecessorTaskIds?: string[] }

/** "2026-11-13" or "2026-11-13T00:00:00.000Z" -> "2026-11-13" (a date, never shifted by a time zone), or null. */
export function dateFromBackend(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const date = typeof value === 'string' ? value.slice(0, 10) : ''
  if (!isValidDate(date)) throw new BackendError(`Not a usable date: ${String(value)}`)
  return date
}

/**
 * A task's `timeInterval` in seconds -> whole minutes, or null (use the global interval). Values that are not whole minutes are
 * treated as unset: most tasks created before 2026-12-02 carry `30`, which no client set.
 */
export function taskIntervalFromBackend(value: unknown): number | null {
  const seconds = typeof value === 'number' ? value : NaN
  return Number.isInteger(seconds) && seconds >= 0 && seconds % 60 === 0 && seconds <= 86_400 ? seconds / 60 : null
}

/** "08:50:00" or "08:50" -> "08:50"; null when absent. A value that is not a time of day is ignored (null), not guessed at. */
export function clockFromBackend(value: unknown): string | null {
  const m = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(value) : null
  return m ? `${m[1]}:${m[2]}` : null
}

const squash = (value: unknown): string => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z]/g, '') : ''

/**
 * The status in a backend task's `state` that the app takes over, or null. The real backend names its states like the app's own
 * statuses in PascalCase (`PendingDispatch` was seen; the others are the same words). Names are accepted in any case and with
 * any separator. Only the states after arrangement are taken over (dispatched, running, interrupted, succeeded, failed,
 * cancelled, ended): the "pending" states describe the plan, which the app knows in more detail (devices, times), so they
 * leave the local status alone. Anything unknown is ignored, never guessed at.
 */
export function executionStatusFromBackend(state: unknown): TaskStatus | null {
  switch (squash(state)) {
    case 'dispatched': return 'dispatched'
    case 'running': case 'executing': case 'inprogress': case 'started': return 'running'
    case 'paused': case 'pause': case 'interrupted': case 'suspended': return 'interrupted'
    case 'succeeded': case 'success': case 'succeed': case 'completed': case 'complete': case 'finished': case 'done': return 'succeeded'
    case 'failed': case 'fail': case 'failure': case 'error': return 'failed'
    case 'cancelled': case 'canceled': case 'cancel': return 'cancelled'
    case 'stopped': case 'stop': case 'ended': case 'end': case 'terminated': return 'ended'
    default: return null
  }
}
/** True when the backend says the task has not started: the app's three "pending" statuses, or the usual words for it. */
export const isWaitingState = (state: unknown): boolean => ['pendingarrangement', 'pendingallocation', 'pendingdispatch', 'pending', 'waiting', 'created', 'new', 'ready', 'notstarted', 'idle', 'todo', 'unstarted'].includes(squash(state))
const EXECUTED: ReadonlySet<TaskStatus> = new Set(['dispatched', 'running', 'interrupted', 'succeeded', 'failed', 'cancelled', 'ended'])

/**
 * The prerequisite ids in a backend task: a list of ids, or of task objects (`{ id }` / `{ taskId }`). Returns null when the
 * backend did not send the list at all (then what the app already knows is kept), and [] when it sent an empty one.
 */
export function predecessorIdsFromBackend(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const ids = value.map((item) => {
    if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
    if (item && typeof item === 'object') { const o = item as Record<string, unknown>; return String(o.id ?? o.taskId ?? '').trim() }
    return ''
  })
  return [...new Set(ids.filter(Boolean))]
}

const LOCAL_ONLY = ['equipment', 'segments', 'startSlot', 'endSlot', 'durationSlots', 'arranged', 'status', 'planningIssue', 'feedback', 'executionLineId', 'executionLineState', 'monitorLineId'] as const

/**
 * A backend task as the app's task. The backend knows a date and a duration in days; it does not know devices, times or
 * status, so those stay as the app computed them (see `existing`). If the backend moved the task to another date, the
 * locally computed schedule is dropped so it can be arranged again.
 */
export function taskFromBackend(dto: BackendTask, strategy: Strategy, existing?: TestTask | null, now = new Date()): TestTask {
  const id = String(dto?.id ?? '').trim()
  const hours = Number(dto?.duration) // the backend's `duration` is in hours
  if (!id || !dto?.satId || !String(dto.name ?? '').trim()) throw new BackendError('A task from the backend is missing its id, satellite or name')
  if (!Number.isInteger(hours) || hours < 1) throw new BackendError(`Task ${id} has an unusable duration: ${String(dto.duration)}`)
  const date = dateFromBackend(dto.startDate)
  const slots = hoursToSlots(hours)
  const base: TestTask = {
    id, satelliteId: dto.satId, name: String(dto.name).trim(), plannedHours: hours, baseSlots: slots, durationSlots: slots,
    predecessors: [], relationsConfigured: false, status: 'pending_arrangement', arranged: false, requestedDate: date,
    equipment: null, segments: [], startSlot: null, endSlot: null, planningIssue: null, feedback: null,
    executionLineId: null, executionLineState: null, monitorLineId: null, repeatOf: null, milestone: null,
    testItemId: dto.testItemId ?? null, startTime: clockFromBackend(dto.startTime), intervalMinutes: taskIntervalFromBackend(dto.timeInterval),
    createdAt: now.toISOString()
  }
  const preds = predecessorIdsFromBackend(dto.predecessorTasks ?? (dto as { predecessorTaskIds?: unknown }).predecessorTaskIds)
  const remote = executionStatusFromBackend(dto.state)
  if (!existing) {
    if (preds) { base.predecessors = preds; base.relationsConfigured = true }
    if (remote) base.status = remote
    return base
  }
  const sameDate = (existing.startSlot == null ? existing.requestedDate : dateOf(dayOfSlot(existing.startSlot))) === date
  const kept: Partial<TestTask> = {}
  if (sameDate) for (const key of LOCAL_ONLY) (kept as Record<string, unknown>)[key] = existing[key]
  const merged: TestTask = {
    ...base,
    // The backend's prerequisites win when it sends some; otherwise what the app knows is kept. An empty list does not clear them:
    // the backend accepts predecessorTaskIds but its /task/list always answers `predecessorTasks: []` (seen 2026-12-01).
    predecessors: preds?.length ? preds : existing.predecessors, relationsConfigured: preds?.length ? true : existing.relationsConfigured, milestone: existing.milestone,
    // An older backend that sends no `startTime` at all leaves the app's own value alone.
    startTime: 'startTime' in dto ? base.startTime : existing.startTime ?? null,
    intervalMinutes: 'timeInterval' in dto ? base.intervalMinutes : existing.intervalMinutes ?? null,
    repeatOf: existing.repeatOf, createdAt: existing.createdAt, baseSlots: sameDate ? existing.baseSlots : slots,
    durationSlots: sameDate ? existing.durationSlots : slots, ...kept
  }
  // The backend's state wins for execution: a task it says ran or is running shows that; one it says has not started cannot
  // keep a local "running" (the app's own simulation) and goes back to waiting for dispatch.
  if (remote) merged.status = remote
  else if (isWaitingState(dto.state) && EXECUTED.has(merged.status)) merged.status = merged.arranged ? 'pending_dispatch' : 'pending_arrangement'
  return merged
}

/**
 * The app's task as the backend's save request. A scheduled task sends the date of its first working day.
 * The backend starts tasks itself, so every task says when: a first task by `startDate` + `startTime` (no interval), a follow-on
 * task by `timeInterval` after the task before it ends (no start time). A follow-on task always sends its interval, the strategy's
 * (`defaultIntervalMinutes`) when it has none of its own.
 */
export function taskToBackend(task: TestTask, defaultIntervalMinutes: number = DEFAULT_STRATEGY.taskIntervalMinutes): BackendTaskDto {
  const lead = roleOf(task) === 'lead'
  const date = task.startSlot != null ? dateOf(dayOfSlot(task.startSlot)) : task.requestedDate
  return {
    id: task.id, satId: task.satelliteId, testItemId: task.testItemId ?? null, name: task.name,
    startDate: date, duration: task.plannedHours, predecessorTaskIds: [...task.predecessors],
    // Always sent: a follow-on task has no start time, and the backend keeps a field a save leaves out (so null clears it).
    startTime: lead ? `${task.startTime}:00` : null,
    timeInterval: lead ? null : (task.intervalMinutes ?? defaultIntervalMinutes) * 60
  }
}

// ---- Positions --------------------------------------------------------------------------------------------------------

export type BackendModule = 'TaskManage' | 'TaskMonitor'
export interface BackendPosition { taskId: string, moduleType: BackendModule, x: number, y: number }

/**
 * The backend can save a position but not delete one. A block that has gone back to the pending area is "cleared" by saving
 * this x (days since 1970 are always far above zero), which reads back as "no position". Proposed convention.
 */
export const CLEARED_POSITION_X = -1

/** Planning board: x is the block's centre as a fractional day (zoom independent), y is pixels from the top of the lane. */
export const boardPositionToBackend = (taskId: string, pos: BoardPosition | null): BackendPosition =>
  pos ? { taskId, moduleType: 'TaskManage', x: pos.dayFrac, y: pos.y } : { taskId, moduleType: 'TaskManage', x: CLEARED_POSITION_X, y: 0 }

/** A saved board position, or null when there is none, it was cleared, or it is not a board position. */
export function boardPositionFromBackend(dto: BackendPosition | null | undefined): BoardPosition | null {
  if (!dto || dto.moduleType !== 'TaskManage' || !Number.isFinite(dto.x) || !Number.isFinite(dto.y) || dto.x <= 0) return null
  return { dayFrac: dto.x, y: dto.y }
}

/** Monitor: the backend keeps one position per task (the app keeps one per day card), so only the height is stored; x is 0. */
export const monitorPositionToBackend = (taskId: string, y: number): BackendPosition => ({ taskId, moduleType: 'TaskMonitor', x: 0, y })

/** The saved monitor height of a task, or null when there is none. */
export function monitorPositionFromBackend(dto: BackendPosition | null | undefined): number | null {
  if (!dto || dto.moduleType !== 'TaskMonitor' || !Number.isFinite(dto.y) || dto.y < 0) return null
  return dto.y
}

// ---- Execution control ------------------------------------------------------------------------------------------------

export type BackendControl = 'Start' | 'Pause' | 'Stop'
/** Proposed mapping (to be confirmed): the backend has no Continue or End. */
export const CONTROL_FOR_ACTION: Record<LineAction, BackendControl> = { start: 'Start', pause: 'Pause', resume: 'Start', end: 'Stop', reload: 'Stop' }
export const controlRequest = (taskId: string, satId: string, action: LineAction) => ({ taskId, satId, controlType: CONTROL_FOR_ACTION[action] })

export { PlanningError }

// ---- Test specification tree ------------------------------------------------------------------------------------------
export interface BackendSpecNode {
  id?: string | number | null, key?: string | null, name?: string | null, children?: BackendSpecNode[] | null,
  isLeaf?: boolean | null, mainVersion?: string | null, testStage?: string | null, satId?: string | null, important?: boolean | null
}
export interface SpecNode {
  /** The value sent as `testItemId` when the node is a leaf. */
  id: string
  name: string
  leaf: boolean
  /** Extra facts shown next to a leaf. */
  version: string | null
  stage: string | null
  important: boolean
  children: SpecNode[]
}

const MAX_SPEC_DEPTH = 12

/** The backend's specification tree as the picker's tree. Nodes without an id or name are dropped, not guessed at. */
export function specTreeFromBackend(data: unknown, depth = 0): SpecNode[] {
  if (data == null) return []
  if (!Array.isArray(data)) throw new BackendError('The test specification tree is not a list')
  if (depth > MAX_SPEC_DEPTH) throw new BackendError('The test specification tree is nested too deeply')
  const out: SpecNode[] = []
  for (const raw of data as BackendSpecNode[]) {
    const id = String(raw?.id ?? raw?.key ?? '').trim()
    const name = String(raw?.name ?? '').trim()
    if (!id || !name) continue
    const children = specTreeFromBackend(raw.children ?? [], depth + 1)
    out.push({
      id, name, leaf: raw.isLeaf === true || (raw.isLeaf == null && children.length === 0),
      version: raw.mainVersion ? String(raw.mainVersion) : null, stage: raw.testStage ? String(raw.testStage) : null,
      important: raw.important === true, children
    })
  }
  return out
}

/** Find a node anywhere in the tree. */
export function findSpecNode(nodes: SpecNode[], id: string): SpecNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const inner = findSpecNode(node.children, id)
    if (inner) return inner
  }
  return null
}
