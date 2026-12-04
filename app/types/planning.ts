/** Language-neutral status codes. Display labels live in utils/planning/status.ts. */
export const TASK_STATUSES = [
  'pending_arrangement',
  'pending_allocation',
  'pending_dispatch',
  'dispatched',
  'running',
  'interrupted',
  'succeeded',
  'failed',
  'cancelled',
  'ended'
] as const

export type TaskStatus = (typeof TASK_STATUSES)[number]

export interface Satellite {
  /** External identifier from the satellite service. */
  id: string
  code: string
  name: string
}

export interface Strategy {
  /** Days after a milestone at which lateness escalates (1-30). */
  nodeOverdueDays: number
  /** Buffer between a predecessor's end and the dependent's start, in days (0-30). */
  taskBufferDays: number
  skipHolidays: boolean
  /** "HH:mm", aligned to 30 minutes. */
  workStart: string
  workEnd: string
  /** Minutes between the end of a task and the start of a task that follows it (0-1440). A follow-on task starts this long after its last prerequisite ends. */
  taskIntervalMinutes: number
}

/** Half-open interval of plant-local 30-minute slots. A task has at most one segment per day. */
export interface Segment {
  start: number
  end: number
}

export interface TestTask {
  /** Local ID: `<satellite code>-<n>`. */
  id: string
  satelliteId: string
  name: string
  /** Planned duration in whole hours (the backend's `duration`). */
  plannedHours: number
  /** Planned working time in 30-minute slots: two per planned hour. */
  baseSlots: number
  /** Scheduled working time: the sum of `segments` (grows past baseSlots when a segment is extended with nothing left to pull). */
  durationSlots: number
  predecessors: string[]
  /** True once the planner explicitly saved prerequisites (an empty list counts). */
  relationsConfigured: boolean
  status: TaskStatus
  /** True once "Complete Arrangement" has processed the task (even if allocation failed). */
  arranged: boolean
  /** Earliest requested start day ("YYYY-MM-DD") chosen by dropping the task on a date lane. */
  requestedDate: string | null
  equipment: string | null
  /** Actual occupied intervals; empty until scheduled. The source of truth for equipment occupancy. */
  segments: Segment[]
  /** Derived from segments (first start / last end, exclusive). Plant-local time in 30-minute slots since 1970-01-01 00:00 (see utils/planning/time.ts). End is exclusive. */
  startSlot: number | null
  endSlot: number | null
  /** Why the last allocation attempt failed, if it did. */
  planningIssue: string | null
  /** Latest downstream report; null until one arrives. */
  feedback: Feedback | null
  executionLineId: string | null
  executionLineState: LineState | null
  /** Set by "Move to Today": tasks moved together form their own execution line. */
  monitorLineId: string | null
  /** For a repeat run: the ID of the original task it repeats. */
  repeatOf: string | null
  /** The test item (leaf of the backend's specification tree) this task was created from, when it has one. */
  testItemId?: string | null
  /**
   * Absolute start time of day ("HH:mm") of the first task of a sequence (a task with no prerequisites), on its date. A task with
   * prerequisites has no absolute time: it starts the strategy's interval after its last prerequisite ends (see planning/timing.ts).
   */
  startTime?: string | null
  /**
   * Minutes between the end of a prerequisite and this task's start, when the lines into this task have their own interval (null:
   * the strategy's). Saved as the task's `timeInterval` in the backend, which has one interval per task, not per line.
   */
  intervalMinutes?: number | null
  /** Optional plant-local date ("YYYY-MM-DD") the task should finish by; lateness is reported against the strategy threshold. */
  milestone: string | null
  createdAt: string
}

/** Snapshot published by the workbench's Complete action; read by the monitoring views. */
export interface MonitorPlan {
  savedAt: string
  version: number
  strategy: Strategy
  satellites: Satellite[]
  tasks: TestTask[]
}

/** Where a block sits when it was dragged freely (not stacked automatically). */
export interface BoardPosition {
  /** Centre of the block in days since 1970-01-01 (fractional): its integer part is the date the block belongs to. */
  dayFrac: number
  /** Pixels from the top of the lane. */
  y: number
}

export interface Layout {
  /** Planning board, by task ID. */
  board: Record<string, BoardPosition>
  /** Monitoring month view, by card key `<task id>:<date>`: the height, and (for a one-day card) where in the lane it was dropped (`dayFrac` as on the board; without it the card is centred in its date column). */
  monitor: Record<string, { y: number, dayFrac?: number }>
  /** Per-date column scale (default 1) of each chart, set by dragging the border between two columns. Chart name -> date -> scale. */
  chartColumns?: Record<string, Record<string, number>>
  /** The width of a date column in each chart (default `ZOOM.initial`), set by dragging that chart's date header sideways. Key: a chart's name, for example `board:<satellite id>`. */
  chartZoom?: Record<string, number>
}

export interface PlanningState {
  version: 8
  strategy: Strategy
  /** Global, advisory: manual edits into non-working time are allowed and flagged. */
  overtimeEnabled: boolean
  satellites: Satellite[]
  tasks: TestTask[]
  monitorPlan: MonitorPlan | null
  /** Execution lines that have been operated, by run ID. */
  monitorRuns: Record<string, ExecutionRun>
  layout: Layout
}

export const STAGE_STATUSES = ['not_started', 'running', 'succeeded', 'failed', 'interrupted', 'skipped'] as const
export type StageStatus = (typeof STAGE_STATUSES)[number]

export interface FeedbackStage {
  id: string
  name: string
  status: StageStatus
  detail: string
  startedAt: string | null
  finishedAt: string | null
}

/** Read-only report from the downstream execution system. */
export interface Feedback {
  source: string
  receivedAt: string | null
  /** Optional task-level result reported with the stages. */
  taskStatus: Extract<TaskStatus, 'running' | 'succeeded' | 'failed' | 'interrupted' | 'cancelled'> | null
  stages: FeedbackStage[]
}

export type LineState = 'idle' | 'running' | 'paused' | 'failed' | 'completed' | 'ended'
/** `reload` stops a completed task (the backend runs a finished task again only after a Stop), so it can be run again. */
export type LineAction = 'start' | 'pause' | 'resume' | 'end' | 'reload'

export interface ExecutionRun {
  id: string
  headTaskId: string
  taskIds: string[]
  /** Plant-local date the line belongs to. */
  day: string
  state: LineState
  startedAt: string
  updatedAt: string
  endedAt?: string
  stoppedTaskIds: string[]
  /** Every operation on the line; `taskId` is set when it was pressed on one task (not on the whole line). */
  actions: Array<{ action: LineAction, at: string, taskId?: string }>
}
