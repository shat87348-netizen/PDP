import type { Segment, Strategy, TestTask } from '../../types/planning.ts'
import type { Calendar } from './calendar.ts'
import { hasCycle } from './arrange.ts'
import { maintenanceSegments } from './schedule.ts'
import { overtimeSlotCount } from './segments.ts'
import { SLOTS_PER_DAY, dayIndex, isValidDate } from './time.ts'

export interface Issue {
  type: 'resource' | 'time' | 'logic'
  /** `block` stops a line from starting. `warning` (milestone overdue past the threshold) and `hint` are advisory. Saving to monitoring is never blocked. */
  severity: 'block' | 'warning' | 'hint'
  taskIds: string[]
  title: string
  detail: string
}

const clash = (a: Segment[], b: Segment[]): boolean => a.some(x => b.some(y => x.start < y.end && y.start < x.end))

export function validateTasks(tasks: TestTask[], strategy: Strategy, calendar: Calendar): Issue[] {
  const issues: Issue[] = []
  const active = tasks.filter(t => t.status !== 'cancelled' && t.arranged)
  const byId = new Map(tasks.map(t => [t.id, t]))

  for (const task of active) {
    if (!task.segments.length || !task.equipment) {
      issues.push({ type: 'time', severity: 'block', taskIds: [task.id], title: 'No time or device yet', detail: task.planningIssue ?? `${task.id} still needs a device and time.` })
      continue
    }
    if (clash(task.segments, maintenanceSegments(task.equipment, calendar))) {
      issues.push({ type: 'time', severity: 'block', taskIds: [task.id], title: 'Scheduled during maintenance', detail: `${task.id} uses ${task.equipment} while it is under maintenance.` })
    }
    const overtime = overtimeSlotCount(task.segments, strategy, calendar)
    if (overtime) issues.push({ type: 'time', severity: 'hint', taskIds: [task.id], title: 'Manual overtime', detail: `${task.id} has ${overtime / 2} h outside working time.` })
    if (task.milestone && isValidDate(task.milestone) && task.endSlot != null) {
      const due = (dayIndex(task.milestone) + 1) * SLOTS_PER_DAY
      if (task.endSlot > due) {
        const late = Math.ceil((task.endSlot - due) / SLOTS_PER_DAY)
        const escalated = late >= strategy.nodeOverdueDays
        issues.push({
          type: 'time', severity: escalated ? 'warning' : 'hint', taskIds: [task.id],
          title: escalated ? 'Milestone overdue' : 'Milestone at risk',
          detail: `${task.id} finishes ${late} day(s) after its milestone ${task.milestone}${escalated ? `, reaching the ${strategy.nodeOverdueDays}-day threshold` : ''}.`
        })
      }
    }
    for (const predId of task.predecessors) {
      const pred = byId.get(predId)
      if (!pred) {
        issues.push({ type: 'logic', severity: 'block', taskIds: [task.id], title: 'Missing prerequisite', detail: `${task.id} refers to ${predId}, which does not exist.` })
      } else if (pred.endSlot != null && task.startSlot != null) {
        if (task.startSlot < pred.endSlot) {
          issues.push({ type: 'logic', severity: 'block', taskIds: [task.id, pred.id], title: 'Starts before its prerequisite ends', detail: `${task.id} starts before ${pred.id} has finished.` })
        } else if (task.startSlot - pred.endSlot < strategy.taskBufferDays * SLOTS_PER_DAY) {
          issues.push({ type: 'logic', severity: 'hint', taskIds: [task.id, pred.id], title: 'Short preparation buffer', detail: `Less than ${strategy.taskBufferDays} day(s) between ${pred.id} and ${task.id}.` })
        }
      }
    }
  }

  const scheduled = active.filter(t => t.segments.length && t.equipment)
  for (let i = 0; i < scheduled.length; i++) {
    for (let j = i + 1; j < scheduled.length; j++) {
      const a = scheduled[i]!, b = scheduled[j]!
      if (a.equipment === b.equipment && clash(a.segments, b.segments)) {
        issues.push({ type: 'resource', severity: 'block', taskIds: [a.id, b.id], title: 'Device used twice', detail: `${a.id} and ${b.id} overlap on ${a.equipment}.` })
      }
    }
  }
  if (hasCycle(tasks)) issues.push({ type: 'logic', severity: 'block', taskIds: [], title: 'Dependency cycle', detail: 'Prerequisites cannot form a loop.' })
  return issues
}

export const blocking = (issues: Issue[]): Issue[] => issues.filter(i => i.severity === 'block')
export const issuesOf = (issues: Issue[], taskId: string): Issue[] => issues.filter(i => i.taskIds.includes(taskId))
