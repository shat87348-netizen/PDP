import type { MonitorPlan, TestTask } from '../types/planning.ts'
import { SLOTS_PER_DAY, dateOf, dayIndex, dayOfSlot } from './planning/time.ts'

export interface Rect { left: number, top: number, right: number, bottom: number }
export interface Point { x: number, y: number }

const cx = (r: Rect) => (r.left + r.right) / 2
const cy = (r: Rect) => (r.top + r.bottom) / 2

export interface Route {
  /** SVG path data of a cubic curve from `from` to `to`; draw an arrowhead at its end (marker orient="auto"). */
  d: string
  start: Point
  end: Point
  /** The middle of the curve, where a label goes. */
  mid: Point
}

/**
 * Curve between two boxes. Left to right when the target is clearly to the right; otherwise bottom/top edges when it is
 * above or below; if the boxes overlap in both directions, a loop on the right-hand side.
 */
export function routeArrow(from: Rect, to: Rect): Route {
  const gap = to.left - from.right
  let start: Point, end: Point, c1: Point, c2: Point
  if (gap >= 8) {
    start = { x: from.right, y: cy(from) }
    end = { x: to.left, y: cy(to) }
    const dx = Math.max(20, gap / 2)
    c1 = { x: start.x + dx, y: start.y }
    c2 = { x: end.x - dx, y: end.y }
  } else if (to.top >= from.bottom - 4) {
    start = { x: cx(from), y: from.bottom }
    end = { x: cx(to), y: to.top }
    const dy = Math.max(20, (end.y - start.y) / 2)
    c1 = { x: start.x, y: start.y + dy }
    c2 = { x: end.x, y: end.y - dy }
  } else if (to.bottom <= from.top + 4) {
    start = { x: cx(from), y: from.top }
    end = { x: cx(to), y: to.bottom }
    const dy = Math.max(20, (start.y - end.y) / 2)
    c1 = { x: start.x, y: start.y - dy }
    c2 = { x: end.x, y: end.y + dy }
  } else {
    start = { x: from.right, y: cy(from) }
    end = { x: to.right, y: cy(to) }
    c1 = { x: start.x + 40, y: start.y }
    c2 = { x: end.x + 40, y: end.y }
  }
  const f = (n: number) => Math.round(n * 10) / 10
  const mid = { x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8, y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8 }
  return { d: `M ${f(start.x)} ${f(start.y)} C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(end.x)} ${f(end.y)}`, start, end, mid }
}

/** A straight draft line from a box towards a point (used while dragging a new link). */
export const draftPath = (from: Rect, to: Point): string =>
  `M ${Math.round(from.right)} ${Math.round(cy(from))} L ${Math.round(to.x)} ${Math.round(to.y)}`

export interface ArrowEdge {
  key: string
  /** Element keys: the element carrying `data-card="<key>"`. */
  from: string
  to: string
  /** A dashed arrow joins separate appearances of one multi-day task; a solid one joins a prerequisite and its dependent. */
  dashed?: boolean
  /** Task IDs involved, for highlighting and for the remove confirmation (prerequisite first). */
  predecessor?: string
  task: string
  /** An open end: the other task is outside the view. `in` runs from the left edge of the view into `to` (`from` is empty);
   *  `out` runs from `from` to the right edge of the view (`to` is empty). */
  open?: 'in' | 'out'
  /** Text drawn at the middle of the arrow (the board shows each line's interval). */
  label?: string
}

/** Prerequisite links of one satellite's planning board. Links need both ends on this satellite. */
export function boardEdges(tasks: TestTask[], satelliteId: string): ArrowEdge[] {
  const own = tasks.filter(t => t.satelliteId === satelliteId)
  const ids = new Set(own.map(t => t.id))
  return own.flatMap(t =>
    t.predecessors.filter(p => ids.has(p)).map(p => ({ key: `${p}->${t.id}`, from: p, to: t.id, predecessor: p, task: t.id })))
}

const dates = (t: TestTask): string[] => t.segments.map(s => dateOf(dayOfSlot(s.start)))
const shown = (t: TestTask): boolean => t.status !== 'cancelled' && t.segments.length > 0

/**
 * Card keys are `<task id>:<date>`. A prerequisite arrow leaves the prerequisite's last day and enters the dependent's first day;
 * a dashed arrow joins the daily blocks of one multi-day task.
 */
export function monthEdges(plan: MonitorPlan): ArrowEdge[] {
  const tasks = plan.tasks.filter(shown)
  const byId = new Map(tasks.map(t => [t.id, t]))
  const edges: ArrowEdge[] = []
  for (const t of tasks) {
    const d = dates(t)
    for (let i = 0; i + 1 < d.length; i++) {
      edges.push({ key: `${t.id}:${d[i]}=>${d[i + 1]}`, from: `${t.id}:${d[i]}`, to: `${t.id}:${d[i + 1]}`, dashed: true, task: t.id })
    }
    for (const p of t.predecessors) {
      const pred = byId.get(p)
      if (!pred) continue
      edges.push({ key: `${p}->${t.id}`, from: `${p}:${dates(pred).at(-1)}`, to: `${t.id}:${d[0]}`, predecessor: p, task: t.id })
    }
  }
  return edges
}

/**
 * Links seen through a window of time [from, to) in slots. `cards` lists, per task, the element keys visible in the window in time
 * order. A link between two visible tasks is a normal arrow (last card of the prerequisite to first card of the dependent). A
 * prerequisite that ended before the window gives one `in` stub into the dependent; a dependent that starts after the window
 * gives one `out` stub from the task.
 */
export function windowEdges(tasks: TestTask[], cards: Map<string, string[]>, from: number, to: number): ArrowEdge[] {
  const byId = new Map(tasks.filter(shown).map(t => [t.id, t]))
  const first = (t: TestTask) => t.segments[0]!.start
  const last = (t: TestTask) => t.segments[t.segments.length - 1]!.end
  const edges: ArrowEdge[] = []
  const stubIn = new Set<string>()
  const stubOut = new Set<string>()
  for (const t of byId.values()) {
    for (const pid of t.predecessors) {
      const pred = byId.get(pid)
      if (!pred) continue
      const own = cards.get(t.id)
      const theirs = cards.get(pid)
      if (own?.length && theirs?.length) {
        edges.push({ key: `${pid}->${t.id}`, from: theirs.at(-1)!, to: own[0]!, predecessor: pid, task: t.id })
      } else if (own?.length && last(pred) <= from && !stubIn.has(t.id)) {
        stubIn.add(t.id)
        edges.push({ key: `in:${pid}->${t.id}`, from: '', to: own[0]!, predecessor: pid, task: t.id, open: 'in' })
      } else if (theirs?.length && first(t) >= to && !stubOut.has(pid)) {
        stubOut.add(pid)
        edges.push({ key: `out:${pid}->${t.id}`, from: theirs.at(-1)!, to: '', predecessor: pid, task: t.id, open: 'out' })
      }
    }
  }
  return edges
}

/** The monitor's day view: every link of a task with work on the date, with open ends for neighbours on other days. */
export function dayEdges(plan: MonitorPlan, date: string): ArrowEdge[] {
  const cards = new Map(plan.tasks.filter(t => shown(t) && dates(t).includes(date)).map(t => [t.id, [`${t.id}:${date}`]]))
  const from = dayIndex(date) * SLOTS_PER_DAY
  return windowEdges(plan.tasks, cards, from, from + SLOTS_PER_DAY)
}
