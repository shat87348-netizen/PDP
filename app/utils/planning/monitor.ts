import type { MonitorPlan, TestTask } from '../../types/planning.ts'
import { addDays, dateOf, dayIndex, dayOfSlot } from './time.ts'

const NOT_EXECUTED: ReadonlySet<string> = new Set(['pending_arrangement', 'pending_allocation', 'pending_dispatch', 'dispatched'])

/** Work that has not started yet. On an earlier date it is shown in orange. */
export const isNotExecuted = (task: Pick<TestTask, 'status'>): boolean => NOT_EXECUTED.has(task.status)

export interface MonitorCell {
  task: TestTask
  date: string
  /** The task also has work on an earlier / later day. */
  continuesFromPrev: boolean
  continuesToNext: boolean
  overdue: boolean
}

/** Cards of one satellite per date, from the published snapshot. Cancelled tasks are left out of the calendar. */
export function cellsBySatellite(plan: MonitorPlan, satelliteId: string, today: string): Map<string, MonitorCell[]> {
  const map = new Map<string, MonitorCell[]>()
  for (const task of plan.tasks) {
    if (task.satelliteId !== satelliteId || task.status === 'cancelled' || !task.segments.length) continue
    task.segments.forEach((seg, index) => {
      const date = dateOf(dayOfSlot(seg.start))
      const cell: MonitorCell = {
        task, date,
        continuesFromPrev: index > 0,
        continuesToNext: index < task.segments.length - 1,
        overdue: date < today && isNotExecuted(task)
      }
      map.set(date, [...(map.get(date) ?? []), cell])
    })
  }
  for (const list of map.values()) list.sort((a, b) => (a.task.startSlot ?? 0) - (b.task.startSlot ?? 0) || a.task.id.localeCompare(b.task.id, undefined, { numeric: true }))
  return map
}

/** The first date a task has work, used to locate it from the task tree. */
export const firstDate = (task: TestTask): string | null => (task.startSlot == null ? null : dateOf(dayOfSlot(task.startSlot)))

export const monthDates = (anchor: string): string[] => {
  const first = `${anchor.slice(0, 7)}-01`
  const days: string[] = []
  for (let d = dayIndex(first); dateOf(d).startsWith(anchor.slice(0, 7)); d++) days.push(dateOf(d))
  return days
}

export { addDays }
