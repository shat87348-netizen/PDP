import type { Feedback, MonitorPlan, Segment, TestTask } from '../../types/planning.ts'
import { PlanningError } from './errors.ts'
import { normalizeSegments, segmentLength } from './segments.ts'
import { slotsToHours } from './strategy.ts'
import { dateOf, dayOfSlot, isValidDate } from './time.ts'

/**
 * Wire format of the HTTP API. Inside the app a time is a 30-minute "slot" counted from 1970-01-01 00:00 in the plant
 * time zone; on the wire it is an ISO 8601 timestamp with the plant UTC offset, so a backend never sees slots.
 * Every timestamp in a request may carry any UTC offset (or Z); responses always use the plant offset.
 */
export const PLANT_UTC_OFFSET = '+08:00'
const OFFSET_MINUTES = 8 * 60
const SLOT_MS = 30 * 60_000
const ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

export const slotToIso = (slot: number): string => `${new Date(slot * SLOT_MS).toISOString().slice(0, 19)}${PLANT_UTC_OFFSET}`

/** Throws PlanningError for malformed timestamps and for anything that is not on a 30-minute boundary. */
export function isoToSlot(value: unknown): number {
  const match = typeof value === 'string' ? ISO_RE.exec(value) : null
  if (!match || !isValidDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59) {
    throw new PlanningError('Timestamps must be ISO 8601 with a UTC offset, for example 2026-11-12T09:00:00+08:00')
  }
  const ms = Date.parse(value as string)
  if (Number.isNaN(ms)) throw new PlanningError('The timestamp is not a valid date and time')
  const wall = ms + OFFSET_MINUTES * 60_000
  if (wall % SLOT_MS !== 0) throw new PlanningError('Timestamps must be on a 30-minute boundary (:00 or :30, no seconds)')
  return wall / SLOT_MS
}

export interface SegmentDto { start: string, end: string }

export interface TaskDto {
  id: string
  satelliteId: string
  name: string
  /** Planned duration in whole hours. */
  plannedHours: number
  /** Planned working time in hours (follows plannedHours until a manual schedule changes it). */
  plannedWorkHours: number
  /** Scheduled working time in hours: the sum of `segments`. Equals plannedWorkHours unless a segment was extended. */
  scheduledWorkHours: number
  predecessors: string[]
  /** False until prerequisites were saved; an empty `predecessors` with true means "explicitly none". */
  relationsConfigured: boolean
  status: TestTask['status']
  /** True once arrangement processed the task (it may still lack time/device: see planningIssue). */
  arranged: boolean
  requestedDate: string | null
  equipment: string | null
  /** Occupied intervals: at most one per day. Empty until scheduled. */
  segments: SegmentDto[]
  start: string | null
  end: string | null
  milestone: string | null
  planningIssue: string | null
  repeatOf: string | null
  executionLineId: string | null
  executionLineState: TestTask['executionLineState']
  monitorLineId: string | null
  feedback: Feedback | null
  createdAt: string
  /** Optimistic-concurrency token: send it back as `expectedVersion` when updating. */
  version: number
}

export const segmentToDto = (s: Segment): SegmentDto => ({ start: slotToIso(s.start), end: slotToIso(s.end) })

export function taskToDto(task: TestTask, version: number): TaskDto {
  const first = task.segments[0]
  const last = task.segments[task.segments.length - 1]
  return {
    id: task.id, satelliteId: task.satelliteId, name: task.name, plannedHours: task.plannedHours,
    plannedWorkHours: slotsToHours(task.baseSlots), scheduledWorkHours: slotsToHours(task.segments.length ? segmentLength(task.segments) : task.baseSlots),
    predecessors: [...task.predecessors], relationsConfigured: task.relationsConfigured, status: task.status, arranged: task.arranged,
    requestedDate: task.requestedDate, equipment: task.equipment, segments: task.segments.map(segmentToDto),
    start: first ? slotToIso(first.start) : null, end: last ? slotToIso(last.end) : null,
    milestone: task.milestone, planningIssue: task.planningIssue, repeatOf: task.repeatOf,
    executionLineId: task.executionLineId, executionLineState: task.executionLineState, monitorLineId: task.monitorLineId,
    feedback: task.feedback ? JSON.parse(JSON.stringify(task.feedback)) as Feedback : null,
    createdAt: task.createdAt, version
  }
}

/** Request segments -> internal segments: strict shape, 30-minute boundaries, one per day, no overlaps. */
export function segmentsFromDto(value: unknown): Segment[] {
  if (!Array.isArray(value) || !value.length) throw new PlanningError('segments must be a non-empty array of { start, end }')
  const segments = value.map((item: { start?: unknown, end?: unknown } | null) => {
    if (!item || typeof item !== 'object') throw new PlanningError('Each segment must be an object with start and end')
    const start = isoToSlot(item.start)
    const end = isoToSlot(item.end)
    if (end <= start) throw new PlanningError('A segment must end after it starts')
    return { start, end }
  })
  return normalizeSegments(segments)
}

export interface PlanDto {
  version: number
  savedAt: string
  strategy: MonitorPlan['strategy']
  satellites: MonitorPlan['satellites']
  tasks: TaskDto[]
}

export const dateOfSlot = (slot: number): string => dateOf(dayOfSlot(slot))
