import type { BoardPosition, PlanningState } from '../../types/planning.ts'
import { clampColumnScale, clampZoom, ZOOM } from '../layout.ts'
import { PlanningError } from './errors.ts'
import { isValidDate } from './time.ts'

const round = (n: number, digits: number): number => Math.round(n * 10 ** digits) / 10 ** digits

/**
 * Remember (or forget, with null) where a block was dropped on the planning board. This is presentation only: it never
 * changes a schedule. A position is ignored while it no longer matches the task's date (see layoutLane).
 */
export function setBoardPosition(state: PlanningState, taskId: string, position: BoardPosition | null): PlanningState {
  if (!state.tasks.some(t => t.id === taskId)) throw new PlanningError(`Task ${taskId} does not exist`)
  if (position === null) {
    if (!(taskId in state.layout.board)) return state
    const { [taskId]: _removed, ...rest } = state.layout.board
    return { ...state, layout: { ...state.layout, board: rest } }
  }
  if (!Number.isFinite(position.dayFrac) || !Number.isFinite(position.y)) throw new PlanningError('The position must be a finite number')
  return { ...state, layout: { ...state.layout, board: { ...state.layout.board, [taskId]: { dayFrac: round(position.dayFrac, 3), y: Math.max(0, Math.round(position.y)) } } } }
}

/** Same for a monitoring card (key `<task id>:<date>`): the height inside the lane, and optionally where across the lane (`dayFrac`: day number plus the fraction of the column). */
export function setMonitorPosition(state: PlanningState, cardKey: string, y: number | null, dayFrac?: number): PlanningState {
  const taskId = cardKey.split(':')[0] ?? ''
  if (!state.tasks.some(t => t.id === taskId)) throw new PlanningError(`Task ${taskId} does not exist`)
  if (y === null) {
    if (!(cardKey in state.layout.monitor)) return state
    const { [cardKey]: _removed, ...rest } = state.layout.monitor
    return { ...state, layout: { ...state.layout, monitor: rest } }
  }
  if (!Number.isFinite(y)) throw new PlanningError('The position must be a finite number')
  return { ...state, layout: { ...state.layout, monitor: { ...state.layout.monitor, [cardKey]: Number.isFinite(dayFrac) ? { y: Math.max(0, Math.round(y)), dayFrac: round(dayFrac!, 3) } : { y: Math.max(0, Math.round(y)) } } } }
}

/**
 * Resize individual date columns of one chart: `patch` maps a date to its scale (1 = back to the chart's width; null/1 removes
 * the entry). Presentation only; other charts keep their own columns.
 */
export function setColumnScales(state: PlanningState, chart: string, patch: Record<string, number | null>): PlanningState {
  if (!chart) throw new PlanningError('A chart needs a name')
  const columns = { ...(state.layout.chartColumns?.[chart] ?? {}) }
  for (const [date, scale] of Object.entries(patch)) {
    if (!isValidDate(date)) throw new PlanningError(`Invalid date: ${date}`)
    if (scale === null || (Number.isFinite(scale) && clampColumnScale(scale) === 1)) delete columns[date]
    else if (Number.isFinite(scale)) columns[date] = clampColumnScale(scale)
    else throw new PlanningError('The column scale must be a finite number')
  }
  const all = { ...(state.layout.chartColumns ?? {}) }
  if (Object.keys(columns).length) all[chart] = columns
  else delete all[chart]
  return { ...state, layout: { ...state.layout, chartColumns: all } }
}

/** The width of a date column in one chart (null or the default = back to the default). Presentation only; other charts are untouched. */
export function setChartWidth(state: PlanningState, chart: string, width: number | null): PlanningState {
  if (!chart) throw new PlanningError('A chart needs a name')
  const widths = { ...(state.layout.chartZoom ?? {}) }
  if (width === null || (Number.isFinite(width) && clampZoom(width) === ZOOM.initial)) {
    if (!(chart in widths)) return state
    delete widths[chart]
  } else if (Number.isFinite(width)) widths[chart] = clampZoom(width)
  else throw new PlanningError('The zoom must be a finite number')
  return { ...state, layout: { ...state.layout, chartZoom: widths } }
}

const CARD_KEY = /^[^:]+:\d{4}-\d{2}-\d{2}$/

/**
 * Replace the saved positions of the given tasks with the ones the backend returned (null = none). Board positions are
 * set per task. The backend keeps one monitor height per task, stored under the task's own id; it replaces that task's
 * per-day month-view heights (day-view heights are not synced and are left alone). Tasks not mentioned are untouched.
 */
export function applyBackendPositions(state: PlanningState, board: Record<string, BoardPosition | null>, monitor: Record<string, number | null>): PlanningState {
  const known = new Set(state.tasks.map(t => t.id))
  const nextBoard = { ...state.layout.board }
  for (const [id, pos] of Object.entries(board)) {
    if (!known.has(id)) continue
    if (pos && Number.isFinite(pos.dayFrac) && Number.isFinite(pos.y)) nextBoard[id] = { dayFrac: round(pos.dayFrac, 3), y: Math.max(0, Math.round(pos.y)) }
    else delete nextBoard[id]
  }
  const nextMonitor = { ...state.layout.monitor }
  for (const [id, y] of Object.entries(monitor)) {
    if (!known.has(id)) continue
    for (const key of Object.keys(nextMonitor)) if (key.startsWith(`${id}:`) && CARD_KEY.test(key)) delete nextMonitor[key]
    if (y !== null && Number.isFinite(y)) nextMonitor[id] = { y: Math.max(0, Math.round(y)) }
    else delete nextMonitor[id]
  }
  return { ...state, layout: { ...state.layout, board: nextBoard, monitor: nextMonitor } }
}
