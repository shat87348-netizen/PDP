import { STAGE_STATUSES, type Feedback, type StageStatus, type TestTask } from '../../types/planning.ts'
import { PlanningError } from './errors.ts'

const TASK_STATUSES = ['running', 'succeeded', 'failed', 'interrupted', 'cancelled'] as const

/** Validates an untrusted downstream report. Throws on anything unusable. */
export function normalizeFeedback(payload: unknown): Feedback {
  const raw = payload as { source?: unknown, receivedAt?: unknown, taskStatus?: unknown, stages?: unknown } | null
  if (!raw || !Array.isArray(raw.stages) || !raw.stages.length) throw new PlanningError('The downstream report has no stages')
  const stages = raw.stages.map((item: { id?: unknown, name?: unknown, status?: unknown, detail?: unknown, startedAt?: unknown, finishedAt?: unknown }) => {
    const id = String(item?.id ?? '').trim()
    const name = String(item?.name ?? '').trim()
    if (!id || !name || !STAGE_STATUSES.includes(item?.status as StageStatus)) throw new PlanningError('A stage in the downstream report has an invalid ID, name or status')
    return { id, name, status: item.status as StageStatus, detail: String(item.detail ?? ''), startedAt: asTimestamp(item.startedAt), finishedAt: asTimestamp(item.finishedAt) }
  })
  if (new Set(stages.map(s => s.id)).size !== stages.length) throw new PlanningError('The downstream report repeats a stage ID')
  const taskStatus = raw.taskStatus ?? null
  if (taskStatus != null && !TASK_STATUSES.includes(taskStatus as (typeof TASK_STATUSES)[number])) throw new PlanningError('The downstream report has an invalid task status')
  return {
    source: String(raw.source ?? 'Downstream execution system'),
    receivedAt: asTimestamp(raw.receivedAt),
    taskStatus: taskStatus as Feedback['taskStatus'],
    stages
  }
}

function asTimestamp(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new PlanningError('A timestamp in the downstream report is not valid')
  return value
}

export function feedbackProgress(feedback: Feedback | null): { total: number, completed: number, label: string } | null {
  if (!feedback?.stages.length) return null
  const { stages } = feedback
  const completed = stages.filter(s => s.status === 'succeeded' || s.status === 'skipped').length
  const activeIndex = stages.findIndex(s => ['failed', 'interrupted', 'running'].includes(s.status))
  const index = activeIndex >= 0 ? activeIndex : stages.findIndex(s => s.status === 'not_started')
  const current = index >= 0 ? stages[index] : null
  const label = completed === stages.length ? 'All stages completed'
    : current ? `Step ${index + 1} of ${stages.length} · ${current.name} · ${current.status.replace('_', ' ')}` : 'Waiting for the downstream system'
  return { total: stages.length, completed, label }
}

const DEMO_STAGES = ['Preparation', 'Environment check', 'Equipment test', 'Data capture', 'Analysis', 'Result review']

/** Sample report for demonstration, shaped like the real one. */
export function demoFeedback(task: Pick<TestTask, 'status'>, receivedAt: string | null = null): Feedback | null {
  const status = task.status
  if (!['running', 'succeeded', 'failed', 'interrupted', 'ended'].includes(status)) return null
  const stages = DEMO_STAGES.map((name, i) => {
    let stageStatus: StageStatus = 'not_started'
    if (status === 'succeeded') stageStatus = 'succeeded'
    else if (i < 2) stageStatus = 'succeeded'
    else if (i === 2) stageStatus = status === 'failed' ? 'failed' : status === 'interrupted' || status === 'ended' ? 'interrupted' : 'running'
    return { id: `stage-${i + 1}`, name, status: stageStatus, detail: '', startedAt: null, finishedAt: null }
  })
  return { source: 'Downstream execution system (demo data)', receivedAt, taskStatus: status === 'ended' ? null : status as Feedback['taskStatus'], stages }
}

/** Statuses for which a task has a feedback dialog. */
export const hasFeedbackDialog = (task: Pick<TestTask, 'status'>): boolean =>
  ['running', 'interrupted', 'succeeded', 'failed', 'ended'].includes(task.status)
