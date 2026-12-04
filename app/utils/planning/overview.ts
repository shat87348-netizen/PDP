import type { PlanningState, Satellite, TestTask } from '../../types/planning.ts'
import type { Calendar } from './calendar.ts'
import { isWorkingDay } from './schedule.ts'
import { SLOTS_PER_DAY, addDays, dateOf, dayIndex, dayOfSlot, datesBetween, weekRange } from './time.ts'

export interface SatelliteSummary {
  satellite: Satellite
  /** Every task of the satellite. */
  total: number
  running: TestTask[]
  pendingArrangement: number
  pendingAllocation: number
  /** Tasks left after the search filter. */
  tasks: TestTask[]
}

/**
 * One search filters cards and Gantt: a matching satellite name shows all its tasks, otherwise only tasks whose
 * name or ID match are shown, and satellites without a match disappear. An empty query shows everything.
 */
export function summarize(state: PlanningState, query: string): SatelliteSummary[] {
  const q = query.trim().toLowerCase()
  const result: SatelliteSummary[] = []
  for (const satellite of state.satellites) {
    const all = state.tasks.filter(t => t.satelliteId === satellite.id)
    const ownerMatch = !q || satellite.name.toLowerCase().includes(q) || satellite.code.toLowerCase() === q
    const tasks = ownerMatch ? all : all.filter(t => t.id.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
    if (!ownerMatch && !tasks.length) continue
    result.push({
      satellite, total: all.length, tasks,
      running: all.filter(t => t.status === 'running'),
      pendingArrangement: all.filter(t => t.status === 'pending_arrangement').length,
      pendingAllocation: all.filter(t => t.status === 'pending_allocation').length
    })
  }
  return result
}

export interface GanttBar { task: TestTask, start: string, end: string }
export interface GanttGroup { satellite: Satellite, bars: GanttBar[], unscheduled: TestTask[] }

const scheduled = (t: TestTask): boolean => t.segments.length > 0 && t.status !== 'cancelled'
const startDate = (t: TestTask): string => dateOf(dayOfSlot(t.segments[0]!.start))
const endDate = (t: TestTask): string => dateOf(dayOfSlot(t.segments[t.segments.length - 1]!.end - 1))

export function ganttGroups(summaries: SatelliteSummary[]): GanttGroup[] {
  return summaries.map(s => ({
    satellite: s.satellite,
    bars: s.tasks.filter(scheduled).map(task => ({ task, start: startDate(task), end: endDate(task) })).sort((a, b) => a.start.localeCompare(b.start) || a.task.id.localeCompare(b.task.id, undefined, { numeric: true })),
    unscheduled: s.tasks.filter(t => !scheduled(t))
  }))
}

/** Week-aligned range covering today and every bar, at least `minDays` long and never more than a year. */
export function ganttRange(groups: GanttGroup[], today: string, minDays = 28): { start: string, end: string } {
  const bars = groups.flatMap(g => g.bars)
  const first = bars.reduce((min, b) => (b.start < min ? b.start : min), today)
  const last = bars.reduce((max, b) => (b.end > max ? b.end : max), today)
  const start = weekRange(first, 1).start
  const end = [addDays(start, minDays - 1), weekRange(last, 1).end].sort().at(-1)!
  return { start, end: dayIndex(end) - dayIndex(start) > 365 ? addDays(start, 365) : end }
}

// ---- Equipment occupancy ---------------------------------------------------------------------------------------

export const MIN_WEEKS = 3
export const MAX_WEEKS = 6

/** Devices that can have bookings: the full catalog (idle ones included) plus any device already used. */
export const deviceNames = (tasks: TestTask[], calendar: Calendar): string[] =>
  [...new Set([...calendar.catalog, ...tasks.map(t => t.equipment).filter((e): e is string => !!e)])]

export function latestFinishDate(tasks: TestTask[]): string | null {
  const ends = tasks.filter(t => t.equipment && scheduled(t)).map(endDate)
  return ends.length ? ends.sort().at(-1)! : null
}

/** Weeks from `start` needed to include `latest`, within [min, max]. */
export function weeksToCover(start: string, latest: string | null, min = MIN_WEEKS, max = 26): number {
  if (!latest) return min
  return Math.min(max, Math.max(min, Math.ceil((dayIndex(latest) - dayIndex(start) + 1) / 7)))
}

export interface DayEntry { task: TestTask, start: number, end: number }
export interface DayCell {
  date: string
  working: boolean
  maintenance: string | null
  entries: DayEntry[]
  /** True when two tasks occupy the device at the same time that day (real intervals, not just the same date). */
  overlap: boolean
}

export function deviceRow(tasks: TestTask[], calendar: Calendar, state: Pick<PlanningState, 'strategy'>, device: string, dates: string[]): DayCell[] {
  const byDate = new Map<string, DayEntry[]>()
  for (const task of tasks) {
    if (task.equipment !== device || task.status === 'cancelled') continue
    for (const seg of task.segments) {
      const date = dateOf(dayOfSlot(seg.start))
      byDate.set(date, [...(byDate.get(date) ?? []), { task, start: seg.start, end: seg.end }])
    }
  }
  return dates.map((date) => {
    const entries = (byDate.get(date) ?? []).sort((a, b) => a.start - b.start)
    const overlap = entries.some((a, i) => entries.slice(i + 1).some(b => a.start < b.end && b.start < a.end))
    const maintenance = calendar.maintenance.find(m => m.equipment === device && date >= m.from && date <= m.to)?.label ?? null
    return { date, working: isWorkingDay(dayIndex(date), state.strategy, calendar), maintenance, entries, overlap }
  })
}

export const windowDates = (start: string, weeks: number): string[] => datesBetween(start, addDays(start, weeks * 7 - 1))
export { SLOTS_PER_DAY }
