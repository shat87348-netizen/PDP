import type { Feedback, FeedbackStage, StageStatus, TestTask } from '../../types/planning.ts'
import { executionStatusFromBackend, isWaitingState } from '../backend/mapping.ts'

/** One stage of a task's run, as the backend's monitor stream reports it. */
export interface LiveEvent { name?: string, endTime?: string, executionStatus?: boolean, executionResult?: string }
/** What the backend's monitor stream says about one task (`TaskStateVo`). */
export interface LiveState { taskState?: string, startPoint?: number, total?: number, events?: LiveEvent[] | null, currentEvent?: LiveEvent | null, lastEvent?: LiveEvent | null }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** One `data:` line of the stream: a map of task id to its state. Anything else (heartbeats are `{}`) gives an empty map. */
export function parseLive(text: string): Record<string, LiveState> {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return {} }
  if (!isObject(raw)) return {}
  const out: Record<string, LiveState> = {}
  for (const [id, value] of Object.entries(raw)) if (isObject(value)) out[id] = withEvents(value as LiveState)
  return out
}

/** A step has a result once the backend gives it an outcome or an end time. */
const finished = (event: LiveEvent): boolean => event.executionStatus === true || event.executionStatus === false || !!event.endTime || !!event.executionResult

/**
 * The stream lists every step of a task in `events`, in order. The first step without a result is the one running now (or
 * waiting to be resumed); the last step with a result is the previous one. Both are filled in for the code that only needs those.
 */
function withEvents(state: LiveState): LiveState {
  const events = Array.isArray(state.events) ? state.events.filter(e => isObject(e)) as LiveEvent[] : null
  if (!events?.length) return { ...state, events: null }
  const done = events.filter(finished)
  const waiting = events.find(e => !finished(e))
  return { ...state, events, lastEvent: state.lastEvent ?? done[done.length - 1] ?? null, currentEvent: state.currentEvent ?? (waiting && ['RUNNING', 'PAUSED'].includes(String(state.taskState).toUpperCase()) ? waiting : null) }
}

const finishedSteps = (state: LiveState | undefined): number => (state?.events ?? []).filter(finished).length

/** How long after a step finished a "PAUSED" task still counts as running (steps were seen up to ~11 s apart). */
export const PROGRESS_WINDOW_MS = 30_000

/**
 * Corrects the backend's run state from the steps it reports. Seen on the real backend (2026-12-01): `COMPLETED` while steps
 * were still finishing, then `PAUSED` while steps went on finishing. So:
 * a COMPLETED or PAUSED task with steps still to do, one of which finished in the last PROGRESS_WINDOW_MS, is RUNNING. A run that
 * really stopped early (a failed step, Stop) also leaves steps undone, so progress is required: once no step has finished for
 * the window, the backend's word stands again. `lastProgress` (task id -> time a step last finished) is kept by the caller.
 */
export function correctLive(next: Record<string, LiveState>, previous: Record<string, LiveState>, lastProgress: Map<string, number>, now: number): Record<string, LiveState> {
  const out: Record<string, LiveState> = {}
  for (const [id, state] of Object.entries(next)) {
    const done = finishedSteps(state)
    const before = previous[id]
    if (before && done > finishedSteps(before)) lastProgress.set(id, now)
    const upper = String(state.taskState ?? '').toUpperCase()
    const total = state.events?.length ?? 0
    const unfinished = total > 0 && done < total
    const progressing = now - (lastProgress.get(id) ?? -Infinity) < PROGRESS_WINDOW_MS
    const running = (upper === 'COMPLETED' || upper === 'PAUSED') && unfinished && progressing
    out[id] = running ? withEvents({ ...state, taskState: 'RUNNING', currentEvent: undefined, lastEvent: undefined }) : state
  }
  return out
}

const STARTED: ReadonlySet<string> = new Set(['running', 'interrupted', 'succeeded', 'failed', 'ended'])

export const LIVE_SOURCE = 'Backend live status stream'

/** The stage report the monitor stream gives for a task: the last finished event and the one running now. Null without either. */
export function feedbackFromLive(state: LiveState | undefined, receivedAt: string | null): Feedback | null {
  const stages: FeedbackStage[] = []
  if (state?.events?.length) {
    const steps = stepsOf({ feedback: null }, state)
    steps.forEach((step, i) => stages.push({ id: `e${i}`, name: step.name, status: step.status, detail: state.events![i]?.executionResult ?? '', startedAt: null, finishedAt: eventTime(state.events![i]?.endTime) ?? null }))
    return { source: LIVE_SOURCE, receivedAt, taskStatus: null, stages }
  }
  const last = state?.lastEvent
  const current = state?.currentEvent
  if (last?.name) stages.push({ id: 'last', name: last.name, status: last.executionStatus === false ? 'failed' : 'succeeded', detail: last.executionResult ?? '', startedAt: null, finishedAt: eventTime(last.endTime) ?? null })
  if (current?.name && current.name !== last?.name) stages.push({ id: 'current', name: current.name, status: 'running', detail: '', startedAt: null, finishedAt: null })
  return stages.length ? { source: LIVE_SOURCE, receivedAt, taskStatus: null, stages } : null
}

const sameStages = (a: Feedback | null, b: Feedback | null): boolean => JSON.stringify(a?.stages ?? null) === JSON.stringify(b?.stages ?? null)

/**
 * Tasks with what the stream reports: the run status (only states the app understands; unknown or "pending" ones leave the task
 * alone) and the stage report. Nothing is copied when nothing differs.
 */
export function applyLiveStatuses(tasks: TestTask[], live: Record<string, LiveState>, receivedAt: string | null = null): { tasks: TestTask[], changed: boolean } {
  let changed = false
  const next = tasks.map((task) => {
    const reported = live[task.id]
    if (!reported) return task
    // The backend's word wins: a task it still lists as waiting is not running, whatever was set here when Start was pressed.
    const status = executionStatusFromBackend(reported.taskState)
      ?? (isWaitingState(reported.taskState) && STARTED.has(task.status) ? (task.arranged ? 'pending_dispatch' : 'pending_arrangement') : null)
    const feedback = feedbackFromLive(reported, receivedAt)
    const newStatus = status && status !== task.status
    const newFeedback = feedback && !sameStages(feedback, task.feedback)
    if (!newStatus && !newFeedback) return task
    changed = true
    return { ...task, ...(newStatus ? { status } : {}), ...(newFeedback ? { feedback } : {}) }
  })
  return { tasks: changed ? next : tasks, changed }
}

/** Completed work: finished, ended or cancelled. The log can hide it. */
export const isCompleted = (task: Pick<TestTask, 'status'>): boolean => ['succeeded', 'ended', 'cancelled'].includes(task.status)

/** The line shown under a task in the log: the event running now, else the last one, with its result. */
export function liveLine(state: LiveState | undefined): string {
  const event = state?.currentEvent?.name ? state.currentEvent : state?.lastEvent
  if (!event?.name) return ''
  return event.executionResult ? `${event.name} · ${event.executionResult}` : event.name
}

/** The steps of a task that is being worked on, as the log lists them under it. */
export interface Step { name: string, status: StageStatus }
export const isActive = (task: Pick<TestTask, 'status'>): boolean => task.status === 'running' || task.status === 'interrupted'

/**
 * The stages the downstream system reported for the task, in order; without them, what the monitor stream says: the last finished
 * event (done, or failed) and the one running now. Stages that have not started are listed only when the report has them.
 */
export function stepsOf(task: Pick<TestTask, 'feedback'>, state: LiveState | undefined): Step[] {
  if (state?.events?.length) {
    const upper = String(state.taskState ?? '').toUpperCase()
    let current = state.events.findIndex(e => !finished(e))
    if (upper !== 'RUNNING' && upper !== 'PAUSED') current = -1
    return state.events.map<Step>((e, i) => ({
      name: e.name ?? '',
      status: e.executionStatus === false ? 'failed' : finished(e) ? 'succeeded' : i === current ? (upper === 'PAUSED' ? 'interrupted' : 'running') : 'not_started'
    }))
  }
  if (task.feedback?.stages.length) return task.feedback.stages.map(s => ({ name: s.name, status: s.status }))
  const steps: Step[] = []
  const last = state?.lastEvent
  const current = state?.currentEvent
  if (last?.name) steps.push({ name: last.name, status: last.executionStatus === false ? 'failed' : 'succeeded' })
  if (current?.name && current.name !== last?.name) steps.push({ name: current.name, status: 'running' })
  return steps
}

/**
 * The steps to show when the list is collapsed: the `edge` steps before the current one and the `edge` after it. The current step
 * is the one running or paused, else the first that has not started, else the last. `before` and `after` count what is left out.
 */
export function windowAround(steps: Step[], edge = 10): { visible: Step[], before: number, after: number } {
  let at = steps.findIndex(s => s.status === 'running' || s.status === 'interrupted')
  if (at < 0) at = steps.findIndex(s => s.status === 'not_started')
  if (at < 0) at = steps.length - 1
  const from = Math.max(0, at - edge)
  const to = Math.min(steps.length, at + edge + 1)
  return { visible: steps.slice(from, to), before: from, after: steps.length - to }
}

export interface LogTask { id: string, name: string, satellite: string }
/** One line of the real-time log about a task: a state change of the task, or a step of its run. */
export interface LogLine {
  level: 'info' | 'success' | 'warning' | 'error'
  task: LogTask
  kind: 'started' | 'resumed' | 'paused' | 'completed' | 'step-started' | 'step-done' | 'step-failed'
  /** The step's name (step lines only) and the result the backend reported with it. */
  step?: string
  result?: string
  /** The time the backend gives for the event, when it gives one ("2026-11-19 23:45:22"). */
  at?: string
  /** The task's backend state in this snapshot. */
  state: string
}

/** "2026-11-19T23:45:22" -> "2026-11-19 23:45:22" (any fraction of a second is dropped). */
export const eventTime = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(value) ? value.slice(0, 19).replace('T', ' ') : undefined

/**
 * What changed between two snapshots of the monitor stream, as log lines. `previous` is what the page knew before; a task the
 * page had not seen yet is mentioned only if it is already running or paused.
 */
export function diffLive(previous: Record<string, LiveState>, next: Record<string, LiveState>, taskOf: (id: string) => LogTask): LogLine[] {
  const lines: LogLine[] = []
  for (const [id, now] of Object.entries(next)) {
    const before = previous[id]
    const task = taskOf(id)
    const state = String(now.taskState ?? '')
    const upper = state.toUpperCase()
    const was = before ? String(before.taskState ?? '').toUpperCase() : ''
    if (upper !== was) {
      if (upper === 'RUNNING') lines.push({ level: 'info', task, kind: was === 'PAUSED' ? 'resumed' : 'started', state })
      else if (upper === 'PAUSED') lines.push({ level: 'warning', task, kind: 'paused', state })
      else if (upper === 'COMPLETED' && before) lines.push({ level: 'success', task, kind: 'completed', state })
    }
    const step = now.currentEvent?.name
    if (step && step !== before?.currentEvent?.name) lines.push({ level: 'info', task, kind: 'step-started', step, state })
    const last = now.lastEvent
    if (last?.name && (last.name !== before?.lastEvent?.name || last.endTime !== before?.lastEvent?.endTime)) {
      const failed = last.executionStatus === false
      lines.push({ level: failed ? 'error' : 'success', task, kind: failed ? 'step-failed' : 'step-done', step: last.name, result: last.executionResult || undefined, at: eventTime(last.endTime), state })
    }
  }
  return lines
}
