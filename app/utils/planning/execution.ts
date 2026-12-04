import type { ExecutionRun, Feedback, LineAction, LineState, MonitorPlan, PlanningState, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { normalizeFeedback } from './feedback.ts'
import { SLOTS_PER_DAY, dayIndex } from './time.ts'

const TERMINAL: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled', 'ended'])
const WAITING: ReadonlySet<string> = new Set(['pending_dispatch', 'dispatched'])

export const ACTION_LABELS: Record<LineAction, string> = { start: 'Run again', pause: 'Stop', resume: 'Continue', end: 'End', reload: 'Reload' }
const ALLOWED: Record<LineState, LineAction[]> = {
  idle: ['start'], running: ['pause', 'end'], paused: ['resume', 'end'], failed: ['start', 'end'], completed: ['end'], ended: ['start']
}

export interface LineControl {
  /** Controls are shown on this task only. */
  headTaskId: string
  taskIds: string[]
  runId: string
  state: LineState
  actions: LineAction[]
  day: string
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/**
 * Today's execution lines: tasks with work today, grouped by prerequisites (an independent task is its own line).
 * Lines are derived on every call; only operated lines are stored (as runs).
 */
export function executionLines(plan: MonitorPlan, runs: Record<string, ExecutionRun>, today: string): LineControl[] {
  const start = dayIndex(today) * SLOTS_PER_DAY
  const tasks = plan.tasks.filter(t => t.arranged && t.status !== 'cancelled' && t.segments.some(s => s.start < start + SLOTS_PER_DAY && s.end > start))
  const byId = new Map(tasks.map(t => [t.id, t]))
  const neighbours = new Map(tasks.map(t => [t.id, new Set<string>()]))
  // Tasks moved to today together form their own line; their original prerequisites stay launch conditions only.
  const connect = (a: string, b: string) => {
    const first = byId.get(a)!
    const second = byId.get(b)!
    if ((first.monitorLineId || second.monitorLineId) && first.monitorLineId !== second.monitorLineId) return
    neighbours.get(a)!.add(b)
    neighbours.get(b)!.add(a)
  }
  const batchHead = new Map<string, string>()
  for (const task of tasks) {
    for (const pred of task.predecessors) if (byId.has(pred)) connect(task.id, pred)
    if (task.monitorLineId) {
      const head = batchHead.get(task.monitorLineId)
      if (head) connect(task.id, head)
      else batchHead.set(task.monitorLineId, task.id)
    }
  }
  const remaining = new Set(byId.keys())
  const lines: LineControl[] = []
  while (remaining.size) {
    const queue = [remaining.values().next().value as string]
    const ids = new Set<string>()
    while (queue.length) {
      const id = queue.pop()!
      if (ids.has(id)) continue
      ids.add(id)
      remaining.delete(id)
      queue.push(...neighbours.get(id)!)
    }
    const members = [...ids].map(id => byId.get(id)!).sort((a, b) => (a.startSlot ?? 0) - (b.startSlot ?? 0) || a.id.localeCompare(b.id, undefined, { numeric: true }))
    const previous = Object.values(runs).find(run => run.day === today && members.some(t => t.executionLineId === run.id))
    const head = members.find(t => t.id === previous?.headTaskId) ?? members.find(t => !t.predecessors.some(p => ids.has(p))) ?? members[0]!
    let state: LineState | undefined = previous?.state
    if (state !== 'ended' && members.every(t => TERMINAL.has(t.status))) {
      state = members.some(t => t.status === 'ended') ? 'ended' : members.some(t => t.status === 'failed') ? 'failed' : 'completed'
    }
    if (!state) {
      state = members.some(t => t.status === 'running') ? 'running'
        : members.some(t => t.status === 'interrupted') ? 'paused'
          : members.some(t => t.status === 'failed') ? 'failed' : 'idle'
    }
    // The backend can interrupt a task on its own (for example after a failed step), while the line here is still stored as
    // running. Such a task must not leave the line stuck: with nothing else running the line counts as paused, and while other
    // members still run (or one failed) Continue is offered alongside the line's usual actions.
    const interrupted = members.some(t => t.status === 'interrupted')
    if (state === 'running' && interrupted && !members.some(t => t.status === 'running')) state = 'paused'
    const actions: LineAction[] = interrupted && (state === 'running' || state === 'failed')
      ? [...ALLOWED[state].filter(a => a !== 'end'), 'resume', 'end']
      : ALLOWED[state]
    lines.push({ headTaskId: head.id, taskIds: [...ids], runId: previous?.id ?? `execution:${today}:${[...ids].sort().join('|')}`, state, actions, day: today })
  }
  return lines
}

/** The buttons of one task in today's monitoring views. */
export interface TaskControl {
  taskId: string
  /** The line the task belongs to today; its run record collects what was pressed. */
  runId: string
  lineTaskIds: string[]
  actions: LineAction[]
}

/**
 * The buttons of each task working today. Every task is run on its own, in the order of the line:
 * - running: Stop and End; interrupted (by Stop here or by the backend): Continue and End;
 * - waiting: Run once every prerequisite inside the line has succeeded (a task right after a completed one, or a first task);
 * - succeeded: Reload (a Stop for the backend, which runs a finished task again only after one); the task then waits and gets Run;
 * - ended: Run again; failed: Run again and End; cancelled: nothing.
 * Run, Run again and Reload on a task stay while the tasks after it are still to come, and disappear once one of them has completed.
 */
export function taskControls(plan: MonitorPlan, runs: Record<string, ExecutionRun>, today: string): Map<string, TaskControl> {
  const out = new Map<string, TaskControl>()
  const byId = new Map(plan.tasks.map(t => [t.id, t]))
  for (const line of executionLines(plan, runs, today)) {
    for (const id of line.taskIds) {
      const task = byId.get(id)!
      const followerDone = line.taskIds.some(other => other !== id && byId.get(other)!.predecessors.includes(id) && byId.get(other)!.status === 'succeeded')
      // The backend starts every task itself at its time (a first task at its start time, a follow-on task its interval after the
      // task before it ends), so a waiting or completed task has no button. The app only restarts work that was cut short.
      const run: LineAction[] = followerDone ? [] : ['start']
      let actions: LineAction[] = []
      if (task.status === 'running') actions = ['pause', 'end']
      else if (task.status === 'interrupted') actions = ['resume', 'end']
      else if (task.status === 'failed') actions = [...run, 'end']
      else if (task.status === 'ended') actions = run
      out.set(id, { taskId: id, runId: line.runId, lineTaskIds: line.taskIds, actions })
    }
  }
  return out
}

/** The state of a line from the states of its tasks. */
function lineStateOf(tasks: TestTask[]): LineState {
  if (tasks.some(t => t.status === 'running')) return 'running'
  if (tasks.some(t => t.status === 'interrupted')) return 'paused'
  if (tasks.every(t => TERMINAL.has(t.status))) return tasks.some(t => t.status === 'failed') ? 'failed' : tasks.some(t => t.status === 'ended') ? 'ended' : 'completed'
  return tasks.some(t => t.status === 'failed') ? 'failed' : tasks.some(t => TERMINAL.has(t.status)) ? 'running' : 'idle'
}

/** Run, stop, continue or end one task of today's lines. Only that task changes; the check runs before anything changes. */
export function controlTask(state: PlanningState, taskId: string, action: LineAction, today: string, at = new Date().toISOString()): PlanningState {
  const plan = state.monitorPlan
  if (!plan) throw new PlanningError('Save the arrangement first (use Complete in the workbench)')
  const control = taskControls(plan, state.monitorRuns, today).get(taskId)
  if (!control) throw new PlanningError('Only tasks working today can be run')
  if (!control.actions.includes(action)) throw new PlanningError('The task has changed. Check its state and try again.')
  const next = clone(state)
  const byId = new Map(next.tasks.map(t => [t.id, t]))
  const task = byId.get(taskId)
  if (!task) throw new PlanningError('The task has changed. Check its state and try again.')
  // Reload: the backend's Stop puts a finished task back to waiting (PendingDispatch), ready to be run again.
  task.status = action === 'pause' ? 'interrupted' : action === 'end' ? 'ended' : action === 'reload' ? 'pending_dispatch' : 'running'
  const members = control.lineTaskIds.map(id => byId.get(id)).filter((t): t is TestTask => !!t)
  const previous = next.monitorRuns[control.runId]
  const lineState = lineStateOf(members)
  const run: ExecutionRun = {
    id: control.runId, headTaskId: previous?.headTaskId ?? control.lineTaskIds[0]!, taskIds: control.lineTaskIds, day: today, state: lineState,
    startedAt: previous?.startedAt ?? at, updatedAt: at, endedAt: lineState === 'ended' ? at : previous?.endedAt,
    stoppedTaskIds: members.filter(t => t.status === 'interrupted').map(t => t.id),
    actions: [...(previous?.actions ?? []), { action, at, taskId }]
  }
  members.forEach((t) => { t.executionLineId = run.id; t.executionLineState = run.state })
  next.monitorRuns = { ...next.monitorRuns, [run.id]: run }
  return publishExecutionFields(next, control.lineTaskIds)
}

export const scheduleKey = (t: TestTask) => JSON.stringify([t.equipment, t.startSlot, t.endSlot, t.durationSlots, t.segments, t.predecessors])

/** Copies execution status and feedback of `ids` from the live tasks into the published snapshot. */
function publishExecutionFields(state: PlanningState, ids: string[]): PlanningState {
  if (!state.monitorPlan) return state
  const live = new Map(state.tasks.map(t => [t.id, t]))
  const selected = new Set(ids)
  return {
    ...state,
    monitorPlan: {
      ...state.monitorPlan,
      tasks: state.monitorPlan.tasks.map((t) => {
        const source = live.get(t.id)
        return selected.has(t.id) && source
          ? { ...t, ...clone({ status: source.status, feedback: source.feedback, executionLineId: source.executionLineId, executionLineState: source.executionLineState }) }
          : t
      })
    }
  }
}

/** Start, stop, continue or end today's line from its head task. All checks run before anything changes. */
export function controlExecution(state: PlanningState, headTaskId: string, action: LineAction, today: string, at = new Date().toISOString(), calendar: Calendar = DEMO_CALENDAR): PlanningState {
  const plan = state.monitorPlan
  if (!plan) throw new PlanningError('Save the arrangement first (use Complete in the workbench)')
  const control = executionLines(plan, state.monitorRuns, today).find(l => l.headTaskId === headTaskId)
  if (!control) throw new PlanningError("Only the head task of today's line can be operated")
  if (!control.actions.includes(action)) throw new PlanningError('The line has changed. Check its state and try again.')
  const members = new Set(control.taskIds)
  const liveById = new Map(state.tasks.map(t => [t.id, t]))

  if (action === 'start') {
    // The time of the tasks is set in the Task Monitoring views (and checked with the operator before the start), so unsaved
    // changes in Satellite Tasks or the strategy do not stop a line.
  }

  const next = clone(state)
  const byId = new Map(next.tasks.map(t => [t.id, t]))
  const targets = control.taskIds.map(id => byId.get(id)!)
  const previous = next.monitorRuns[control.runId]
  const run: ExecutionRun = {
    id: control.runId, headTaskId: control.headTaskId, taskIds: control.taskIds, day: today, state: control.state,
    startedAt: previous?.startedAt ?? at, stoppedTaskIds: previous?.stoppedTaskIds ?? [], endedAt: previous?.endedAt,
    updatedAt: at, actions: [...(previous?.actions ?? []), { action, at }]
  }
  // The front end holds no task back for its status or for prerequisites outside the line: the backend decides whether it may run.
  // Inside the line the order stays: a task follows the tasks it comes after. A line that is over starts again from its first tasks.
  const inLine = (t: TestTask) => t.predecessors.filter(p => members.has(p))
  const over = targets.every(t => TERMINAL.has(t.status))
  const eligible = () => over
    ? targets.filter(t => t.status !== 'cancelled' && !inLine(t).length)
    : targets.filter(t => WAITING.has(t.status) && inLine(t).every(p => byId.get(p)?.status === 'succeeded'))
  if (action === 'start' || action === 'resume') {
    // Continue resumes every interrupted task of the line: the ones Stop interrupted here and the ones the backend interrupted itself.
    const resumed = action === 'resume' ? targets.filter(t => t.status === 'interrupted') : []
    const active = action === 'resume' ? resumed : eligible()
    active.forEach((t) => { t.status = 'running' })
    run.state = 'running'
    run.stoppedTaskIds = []
  } else if (action === 'pause') {
    run.stoppedTaskIds = targets.filter(t => t.status === 'running').map(t => t.id)
    targets.filter(t => run.stoppedTaskIds.includes(t.id)).forEach((t) => { t.status = 'interrupted' })
    run.state = 'paused'
  } else {
    // Stopping a completed line tells the backend about every task in it (the line's state comes from the published plan, which
    // the live copy may lag behind); otherwise only unfinished tasks are ended.
    targets.filter(t => control.state === 'completed' ? t.status !== 'cancelled' : !TERMINAL.has(t.status)).forEach((t) => { t.status = 'ended' })
    run.state = 'ended'
    run.endedAt = at
    run.stoppedTaskIds = []
  }
  targets.forEach((t) => { t.executionLineId = run.id; t.executionLineState = run.state })
  next.monitorRuns = { ...next.monitorRuns, [run.id]: run }
  return publishExecutionFields(next, control.taskIds)
}


/**
 * Applies a downstream report to a task. Stages are always updated. A reported task status is adopted unless it would
 * undo a finished task, reopen an ended line or restart a stopped one. When a task in a running line succeeds, the
 * tasks that were waiting for it start.
 */
export function applyFeedback(state: PlanningState, taskId: string, payload: unknown): PlanningState {
  const feedback: Feedback = normalizeFeedback(payload)
  if (!state.tasks.some(t => t.id === taskId)) throw new PlanningError('The report belongs to a task that does not exist')
  const next = clone(state)
  const byId = new Map(next.tasks.map(t => [t.id, t]))
  const task = byId.get(taskId)!
  const run = task.executionLineId ? next.monitorRuns[task.executionLineId] : undefined
  const old = task.status
  task.feedback = feedback
  const reported = feedback.taskStatus
  if (reported) {
    const keep = run?.state === 'ended' || (TERMINAL.has(old) && !TERMINAL.has(reported)) || (run?.state === 'paused' && reported === 'running')
    if (!keep) task.status = reported
  }
  if (run) {
    const members = run.taskIds.map(id => byId.get(id)!)
    if (run.state === 'running' && task.status === 'succeeded' && old !== 'succeeded') {
      members.filter(t => WAITING.has(t.status) && t.predecessors.every(p => byId.get(p)?.status === 'succeeded')).forEach((t) => { t.status = 'running' })
    }
    if (run.state !== 'ended') {
      if (members.every(t => TERMINAL.has(t.status))) run.state = members.some(t => t.status === 'failed') ? 'failed' : 'completed'
      else if (members.some(t => t.status === 'failed')) run.state = 'failed'
    }
    members.forEach((t) => { t.executionLineState = run.state })
    return publishExecutionFields(next, run.taskIds)
  }
  return publishExecutionFields(next, [taskId])
}
