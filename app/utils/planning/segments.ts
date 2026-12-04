import type { Segment, Strategy, TestTask } from '../../types/planning.ts'
import type { Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { isWorkingSlot, nextWorkingSlot, workWindow } from './schedule.ts'
import { SLOTS_PER_DAY, dayOfSlot } from './time.ts'

export const segmentLength = (segments: Segment[]): number => segments.reduce((sum, s) => sum + s.end - s.start, 0)

const HORIZON = 800 * SLOTS_PER_DAY

/** Working-pattern segments (one per working day) covering `amount` slots, starting at or after `from`. */
function workPattern(from: number, amount: number, strategy: Strategy, calendar: Calendar): Segment[] {
  const win = workWindow(strategy)
  const out: Segment[] = []
  let remaining = amount
  let cursor = from
  while (remaining > 0) {
    const start = nextWorkingSlot(cursor, strategy, calendar, from + HORIZON)
    if (start == null) throw new PlanningError('There is not enough schedule range left for this task')
    const day = dayOfSlot(start)
    const take = Math.min(remaining, day * SLOTS_PER_DAY + win.end - start)
    out.push({ start, end: start + take })
    remaining -= take
    cursor = (day + 1) * SLOTS_PER_DAY
  }
  return out
}

/**
 * Segments for `duration` slots starting exactly at `start`. The first day is one continuous segment: it runs to the end
 * of working hours when it starts inside or before them, otherwise (non-working day or after hours) to midnight.
 * Later days follow the normal working pattern.
 */
export function buildSegments(start: number, duration: number, strategy: Strategy, calendar: Calendar): Segment[] {
  if (!Number.isInteger(start) || start < 0) throw new PlanningError('Choose a start time on a 30-minute step')
  if (!Number.isInteger(duration) || duration < 1) throw new PlanningError('The working duration must be a positive multiple of 30 minutes')
  const win = workWindow(strategy)
  const day = dayOfSlot(start)
  const windowEnd = day * SLOTS_PER_DAY + win.end
  const workingDay = nextWorkingSlot(day * SLOTS_PER_DAY, strategy, calendar, (day + 1) * SLOTS_PER_DAY) != null
  const firstLimit = workingDay && start < windowEnd ? windowEnd : (day + 1) * SLOTS_PER_DAY
  const take = Math.min(duration, firstLimit - start)
  const first: Segment = { start, end: start + take }
  return duration > take ? [first, ...workPattern((day + 1) * SLOTS_PER_DAY, duration - take, strategy, calendar)] : [first]
}

/** Sorts, splits at midnight and merges touching pieces; rejects overlaps and two segments on one day. */
export function normalizeSegments(input: Segment[]): Segment[] {
  const pieces: Segment[] = []
  for (const seg of [...input].sort((a, b) => a.start - b.start)) {
    if (!(seg.end > seg.start) || !Number.isInteger(seg.start) || !Number.isInteger(seg.end) || seg.start < 0) {
      throw new PlanningError('A segment must be at least 30 minutes long')
    }
    for (let start = seg.start; start < seg.end;) {
      const end = Math.min(seg.end, (dayOfSlot(start) + 1) * SLOTS_PER_DAY)
      pieces.push({ start, end })
      start = end
    }
  }
  const merged: Segment[] = []
  for (const piece of pieces) {
    const last = merged[merged.length - 1]
    if (last && piece.start < last.end) throw new PlanningError('Segments of one task cannot overlap')
    if (last && last.end === piece.start && dayOfSlot(last.start) === dayOfSlot(piece.start)) last.end = piece.end
    else merged.push({ ...piece })
  }
  const days = new Set<number>()
  for (const seg of merged) {
    const day = dayOfSlot(seg.start)
    if (days.has(day)) throw new PlanningError('A task can have only one continuous segment per day')
    days.add(day)
  }
  return merged
}

export const shiftSegments = (segments: Segment[], delta: number): Segment[] =>
  normalizeSegments(segments.map(s => ({ start: s.start + delta, end: s.end + delta })))

/**
 * Drag one edge of one segment by `delta` slots (kept inside its day, at least one slot long).
 * Effort is conserved when possible: a shorter result re-adds the missing work on later working days, and a longer
 * one first pulls work back from later segments; only when nothing is left to pull does the total effort grow.
 */
export function resizeSegments(task: TestTask, index: number, edge: 'start' | 'end', delta: number, strategy: Strategy, calendar: Calendar): Segment[] {
  const segments = task.segments.map(s => ({ ...s }))
  const seg = segments[index]
  if (!seg) throw new PlanningError('That segment does not exist')
  const day = dayOfSlot(seg.start)
  if (edge === 'start') seg.start = Math.min(Math.max(seg.start + delta, day * SLOTS_PER_DAY), seg.end - 1)
  else seg.end = Math.max(Math.min(seg.end + delta, (day + 1) * SLOTS_PER_DAY), seg.start + 1)

  const total = segmentLength(segments)
  if (total < task.baseSlots) {
    const last = segments[segments.length - 1]!
    segments.push(...workPattern((dayOfSlot(last.end - 1) + 1) * SLOTS_PER_DAY, task.baseSlots - total, strategy, calendar))
  } else if (total > task.baseSlots) {
    let surplus = total - task.baseSlots
    for (let i = segments.length - 1; i > index && surplus > 0; i--) {
      const target = segments[i]!
      const cut = Math.min(surplus, target.end - target.start)
      target.end -= cut
      surplus -= cut
      if (target.end === target.start) segments.splice(i, 1)
    }
  }
  return normalizeSegments(segments)
}

export const overtimeSlotCount = (segments: Segment[], strategy: Strategy, calendar: Calendar): number => {
  let count = 0
  for (const seg of segments) for (let slot = seg.start; slot < seg.end; slot++) if (!isWorkingSlot(slot, strategy, calendar)) count++
  return count
}

/** Sets the schedule fields that are derived from segments. */
export function withSegments(task: TestTask, equipment: string | null, segments: Segment[]): TestTask {
  const first = segments[0]
  const last = segments[segments.length - 1]
  return {
    ...task,
    equipment,
    segments,
    startSlot: first ? first.start : null,
    endSlot: last ? last.end : null,
    durationSlots: segments.length ? segmentLength(segments) : task.baseSlots
  }
}
