import type { Segment, Strategy, TestTask } from '../../types/planning.ts'
import type { Calendar } from './calendar.ts'
import { parseTimeToSlot } from './strategy.ts'
import { SLOTS_PER_DAY, dateOf, dayIndex, dayOfSlot, isWeekend } from './time.ts'

export type { Segment }

export const isWorkingDay = (day: number, strategy: Strategy, calendar: Calendar): boolean =>
  !strategy.skipHolidays || !(isWeekend(day) || calendar.holidays.has(dateOf(day)))

export function workWindow(strategy: Strategy): { start: number, end: number } {
  return { start: parseTimeToSlot(strategy.workStart) ?? 18, end: parseTimeToSlot(strategy.workEnd) ?? 36 }
}

export function isWorkingSlot(slot: number, strategy: Strategy, calendar: Calendar): boolean {
  const day = dayOfSlot(slot)
  const within = slot - day * SLOTS_PER_DAY
  const win = workWindow(strategy)
  return isWorkingDay(day, strategy, calendar) && within >= win.start && within < win.end
}

/** First working slot >= `slot`, or null if none exists before `limit`. */
export function nextWorkingSlot(slot: number, strategy: Strategy, calendar: Calendar, limit: number): number | null {
  const win = workWindow(strategy)
  let current = slot
  while (current < limit) {
    const day = dayOfSlot(current)
    if (isWorkingDay(day, strategy, calendar)) {
      const within = current - day * SLOTS_PER_DAY
      if (within < win.start) return day * SLOTS_PER_DAY + win.start
      if (within < win.end) return current
    }
    current = (day + 1) * SLOTS_PER_DAY
  }
  return null
}

/**
 * Consumes `duration` working slots from `start` (which must be a working slot).
 * Returns one segment per working day touched, so gaps (nights, weekends) stay free.
 */
export function consume(start: number, duration: number, strategy: Strategy, calendar: Calendar, limit: number): { segments: Segment[], end: number } | null {
  const win = workWindow(strategy)
  const segments: Segment[] = []
  let remaining = duration
  let slot = start
  while (remaining > 0) {
    const day = dayOfSlot(slot)
    const take = Math.min(remaining, day * SLOTS_PER_DAY + win.end - slot)
    segments.push({ start: slot, end: slot + take })
    remaining -= take
    if (remaining > 0) {
      const next = nextWorkingSlot((day + 1) * SLOTS_PER_DAY, strategy, calendar, limit)
      if (next == null) return null
      slot = next
    }
  }
  const last = segments[segments.length - 1]
  return last ? { segments, end: last.end } : null
}

export const taskSegments = (task: TestTask): Segment[] => task.segments

const overlaps = (a: Segment[], b: Segment[]): Segment | null => {
  for (const x of a) for (const y of b) if (x.start < y.end && y.start < x.end) return y
  return null
}

export type Bookings = Map<string, Segment[]>

export function buildBookings(tasks: TestTask[], excludeIds: ReadonlySet<string> = new Set()): Bookings {
  const bookings: Bookings = new Map()
  for (const task of tasks) {
    if (!task.equipment || !task.segments.length || task.status === 'cancelled' || excludeIds.has(task.id)) continue
    bookings.set(task.equipment, [...(bookings.get(task.equipment) ?? []), ...task.segments])
  }
  return bookings
}

export const maintenanceSegments = (equipment: string, calendar: Calendar): Segment[] =>
  calendar.maintenance.filter(item => item.equipment === equipment)
    .map(item => ({ start: dayIndex(item.from) * SLOTS_PER_DAY, end: (dayIndex(item.to) + 1) * SLOTS_PER_DAY }))

export interface Allocation { equipment: string, startSlot: number, endSlot: number, segments: Segment[] }

/**
 * Earliest working slot >= `lowerBound` where `durationSlots` of work fit on some device,
 * avoiding maintenance and other bookings. First-fit over devices in calendar order.
 */
export function allocate(durationSlots: number, lowerBound: number, bookings: Bookings, strategy: Strategy, calendar: Calendar, horizonDays = 365): Allocation | null {
  const limit = lowerBound + horizonDays * SLOTS_PER_DAY
  const blocked = new Map(calendar.equipment.map(name => [name, [...maintenanceSegments(name, calendar), ...(bookings.get(name) ?? [])]]))
  let slot = nextWorkingSlot(lowerBound, strategy, calendar, limit)
  while (slot != null && slot < limit) {
    const run = consume(slot, durationSlots, strategy, calendar, limit + 400 * SLOTS_PER_DAY)
    if (!run) return null
    for (const equipment of calendar.equipment) {
      if (!overlaps(run.segments, blocked.get(equipment) ?? [])) return { equipment, startSlot: slot, endSlot: run.end, segments: run.segments }
    }
    slot = nextWorkingSlot(slot + 1, strategy, calendar, limit)
  }
  return null
}
