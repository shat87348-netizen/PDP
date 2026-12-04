import type { PlanningState, Segment, TestTask } from '../../types/planning.ts'
import { DEMO_CALENDAR, type Calendar } from './calendar.ts'
import { PlanningError } from './errors.ts'
import { syncToPlan } from './monitorEdit.ts'
import { allocate, buildBookings } from './schedule.ts'
import { buildSegments, withSegments } from './segments.ts'
import { SLOTS_PER_DAY, dateOf, dayIndex, dayOfSlot, isValidDate } from './time.ts'
import { MAX_TASK_NAME } from './tasks.ts'
import { validateTasks, type Issue } from './validate.ts'
import { randomPlacement } from './workbench.ts'

/** `<root>-R<n>`: numbered per original task, so a repeat of a repeat still counts against the original. */
export function nextRepeatId(tasks: TestTask[], source: TestTask): string {
  const root = source.repeatOf ?? source.id
  const prefix = `${root}-R`
  const used = tasks.filter(t => t.id.startsWith(prefix)).map(t => Number(t.id.slice(prefix.length))).filter(Number.isInteger)
  return `${prefix}${Math.max(0, ...used) + 1}`
}

/** A name for the copy: the source's name with a new random id in place of an earlier one, within the name limit. */
export function copyName(name: string, random: () => number = Math.random): string {
  const id = random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0')
  return `${name.replace(/_[A-Z0-9]{6}$/, '').slice(0, MAX_TASK_NAME - id.length - 1)}_${id}`
}

export interface Placement {
  state: PlanningState
  /** The new task. Its id is provisional until the backend (when there is one) gives it its own. */
  task: TestTask
  issues: Issue[]
}

/**
 * Drop a task from the tree onto a satellite row for `date`; the day view may also give a 30-minute start (`startSlotInDay`).
 * Every drop creates a NEW task with its own ID, name, schedule and empty feedback, owned by the target satellite. The original,
 * whatever its state, keeps its owner, schedule, history and feedback. The copy is an independent line; prerequisites of the same
 * satellite stay as launch conditions. Nothing is started.
 *
 * Free working time and a free device on that date are used when there are any. Otherwise (a day off, a full day) the copy is
 * still put on that date, and the clashes are returned as issues.
 */
export function placeFromTree(
  state: PlanningState, taskId: string, targetSatelliteId: string, date: string, startSlotInDay: number | null,
  today: string, at = new Date().toISOString(), calendar: Calendar = DEMO_CALENDAR, random: () => number = Math.random
): Placement {
  if (!state.monitorPlan) throw new PlanningError('Save the arrangement first (use Complete in the workbench)')
  const source = state.tasks.find(t => t.id === taskId)
  if (!source) throw new PlanningError(`Task ${taskId} does not exist`)
  if (!state.satellites.some(s => s.id === targetSatelliteId)) throw new PlanningError('Drop the task on a satellite row')
  if (!isValidDate(date)) throw new PlanningError('Invalid date')
  if (startSlotInDay != null && (!Number.isInteger(startSlotInDay) || startSlotInDay < 0 || startSlotInDay >= SLOTS_PER_DAY)) throw new PlanningError('Choose a start on a 30-minute step')

  const id = nextRepeatId(state.tasks, source)
  const draft: TestTask = {
    ...JSON.parse(JSON.stringify(source)) as TestTask,
    id, name: copyName(source.name, random), satelliteId: targetSatelliteId, arranged: true, relationsConfigured: true, requestedDate: null,
    planningIssue: null, durationSlots: source.baseSlots, feedback: null, executionLineId: null, executionLineState: null,
    monitorLineId: `place:${today}:${id}`, repeatOf: source.repeatOf ?? source.id, milestone: null, createdAt: at,
    predecessors: targetSatelliteId === source.satelliteId ? [...source.predecessors] : [], segments: [], startSlot: null, endSlot: null
  }

  const bound = dayIndex(date) * SLOTS_PER_DAY + (startSlotInDay ?? 0)
  const preferred = source.equipment ? [source.equipment, ...calendar.equipment.filter(e => e !== source.equipment)] : calendar.equipment
  let spot: { equipment: string, segments: Segment[] } | null = allocate(draft.baseSlots, bound, buildBookings(state.tasks), state.strategy, { ...calendar, equipment: preferred })
  if (!spot || dateOf(dayOfSlot(spot.segments[0]!.start)) !== date) {
    const pick = startSlotInDay == null ? randomPlacement(state, draft, date, calendar, random) : { equipment: preferred[0]!, startSlot: bound }
    spot = { equipment: pick.equipment, segments: buildSegments(pick.startSlot, draft.baseSlots, state.strategy, calendar) }
  }
  const placed: TestTask = { ...withSegments(draft, spot.equipment, spot.segments), status: 'pending_dispatch' }
  const next = syncToPlan({ ...state, tasks: [...state.tasks, placed] }, [placed.id])
  return { state: next, task: placed, issues: validateTasks(next.tasks, next.strategy, calendar).filter(i => i.taskIds.includes(placed.id)) }
}
