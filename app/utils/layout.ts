/** Geometry of the waterfall (date-lane) views: zoom, how blocks are laid out, and where a dropped block lands. */

export const ZOOM = { min: 56, max: 320, initial: 176 } as const
export const clampZoom = (width: number): number => Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(Number.isFinite(width) ? width : ZOOM.initial)))

/**
 * A task block has one fixed size and shows the same text whatever the zoom: zooming a chart changes its columns, never the
 * blocks. Blocks are placed by date and may stick out of a narrow column.
 */
export const BLOCK_SIZE = { w: 164, h: 108 } as const
/** The block of the planning board and of the monitoring month view: the task's name and device, nothing more. */
export const COMPACT_BLOCK = { w: 164, h: 40 } as const
/** The header text of a date column shortens as the column gets narrower: full, short, or just the day number. */
export type Density = 'full' | 'compact' | 'mini'
export const densityFor = (columnWidth: number): Density => columnWidth >= 140 ? 'full' : columnWidth >= 96 ? 'compact' : 'mini'
export const NODE_MARGIN = 6
export const NODE_GAP = 8
export const LANE_PAD = 8
export const LANE_MIN_HEIGHT = 176
/**
 * The height of every chart: lane and row heights follow it (never the blocks or their text). 1 is the designed height. One
 * value for all charts; dragging any chart's header or lane edge up or down changes it.
 */
export const HEIGHT_ZOOM = { min: 0.5, max: 2, initial: 1 } as const
export const clampHeightZoom = (scale: number): number => Math.min(HEIGHT_ZOOM.max, Math.max(HEIGHT_ZOOM.min, Math.round((Number.isFinite(scale) ? scale : 1) * 100) / 100))

// ---- Columns: the global width times a per-column scale ---------------------------------------------------------------
/** A column's own scale relative to the shared zoom (1 = untouched). Set by dragging the border between two columns. */
export const COLUMN_SCALE = { min: 0.1, max: 8 } as const
export const MIN_COLUMN = 40
export const clampColumnScale = (scale: number): number => Math.min(COLUMN_SCALE.max, Math.max(COLUMN_SCALE.min, Math.round((Number.isFinite(scale) ? scale : 1) * 1000) / 1000))

export interface Columns {
  /** Day index (days since 1970-01-01) of the first column. */
  startDay: number
  lefts: number[]
  widths: number[]
  total: number
}

/** Columns laid side by side. `scaleOf(i)` is the scale of column i (default: all 1); no column is narrower than `minWidth`. */
export function columnGeometry(startDay: number, count: number, columnWidth: number, scaleOf: (index: number) => number = () => 1, minWidth: number = MIN_COLUMN): Columns {
  const lefts: number[] = []
  const widths: number[] = []
  let x = 0
  for (let i = 0; i < count; i++) {
    const w = Math.max(minWidth, Math.round(columnWidth * clampColumnScale(scaleOf(i))))
    lefts.push(x)
    widths.push(w)
    x += w
  }
  return { startDay, lefts, widths, total: x }
}
export const uniformColumns = (startDay: number, count: number, columnWidth: number): Columns => columnGeometry(startDay, count, columnWidth)

/** The column under x (0-based), clamped to the first and last column, with how far across it x is (0..1). */
export function locateColumn(x: number, columns: Columns): { index: number, fraction: number } {
  const last = columns.widths.length - 1
  if (last < 0) return { index: 0, fraction: 0 }
  if (x <= 0) return { index: 0, fraction: 0 }
  if (x >= columns.total) return { index: last, fraction: 0.999 }
  let index = 0
  while (index < last && x >= columns.lefts[index + 1]!) index++
  return { index, fraction: (x - columns.lefts[index]!) / columns.widths[index]! }
}

/**
 * Dragging the right border of a column by `dx`: only that column changes width (never below `min`); every other column,
 * including the one to its right, keeps its width.
 */
export function dragEdge(width: number, dx: number, min: number = MIN_COLUMN): number {
  return Math.max(min, Math.round(width + dx))
}

// ---- Laying blocks out in a lane --------------------------------------------------------------------------------------
export interface LaneItem {
  id: string
  /** Day index (days since 1970-01-01) of the date the block belongs to. */
  day: number
  /** A free position; used only while its integer part is `day`. */
  pos?: { dayFrac: number, y: number } | null
}

export interface Placed { id: string, x: number, y: number, w: number, h: number, free: boolean }

/**
 * Places blocks in a lane. Every block has the same fixed size (`BLOCK_SIZE`). A block with a valid free position goes
 * exactly there (blocks may overlap: nothing is restricted). Every other block is stacked under its date, in the order
 * given. `heightScale` only makes the lane taller or shorter: it never changes a block. The lane grows to fit the lowest
 * block and shrinks back when blocks move up.
 */
export function layoutLane(items: LaneItem[], columns: Columns, minHeight = LANE_MIN_HEIGHT, heightScale = 1, size: { w: number, h: number } = BLOCK_SIZE): { placed: Placed[], height: number } {
  const stacked = new Map<number, number>()
  const placed: Placed[] = []
  const { w, h } = size
  const last = columns.widths.length - 1
  for (const item of items) {
    const index = item.day - columns.startDay
    if (index < 0 || index > last) continue
    const colLeft = columns.lefts[index]!
    const colWidth = columns.widths[index]!
    const pos = item.pos
    if (pos && Number.isFinite(pos.dayFrac) && Number.isFinite(pos.y) && Math.floor(pos.dayFrac) === item.day) {
      placed.push({ id: item.id, x: colLeft + (pos.dayFrac - item.day) * colWidth - w / 2, y: Math.max(0, Math.round(pos.y)), w, h, free: true })
    } else {
      const y = stacked.get(item.day) ?? LANE_PAD
      stacked.set(item.day, y + h + NODE_GAP)
      placed.push({ id: item.id, x: colLeft + NODE_MARGIN, y, w, h, free: false })
    }
  }
  const bottom = placed.reduce((max, p) => Math.max(max, p.y + p.h), 0)
  return { placed, height: Math.max(Math.round(minHeight * heightScale), bottom + LANE_PAD) }
}

/** Keeps a box inside a region: the new top-left of a `w` x `h` box wanted at (`x`, `y`). A box larger than the region sticks to its top-left. */
export function keepInside(x: number, y: number, w: number, h: number, region: { left: number, top: number, right: number, bottom: number }): { x: number, y: number } {
  return { x: Math.max(region.left, Math.min(region.right - w, x)), y: Math.max(region.top, Math.min(region.bottom - h, y)) }
}

export interface Drop { day: number, dayFrac: number, y: number }

/**
 * Where a block lands when dropped. `canvas` is the lane's on-screen box (it already moves with scrolling), `grab` is
 * where inside the block it was held. The block's centre decides the date; it is kept inside the visible range.
 */
export function dropPosition(point: { x: number, y: number }, canvas: { left: number, top: number }, grab: { x: number, y: number }, width: number, columns: Columns, options: { maxY?: number } = {}): Drop {
  const centre = point.x - canvas.left - grab.x + width / 2
  const { index, fraction } = locateColumn(centre, columns)
  const dayFrac = columns.startDay + index + Math.min(0.999, fraction)
  // The block stays inside the lane (`maxY` is the lowest top edge that still fits).
  const top = Math.min(options.maxY ?? Infinity, Math.max(0, point.y - canvas.top - grab.y))
  return { day: columns.startDay + index, dayFrac: Math.round(dayFrac * 1000) / 1000, y: Math.max(0, Math.round(top)) }
}

/**
 * The scroll position that puts an element in the middle of a scroll area. All numbers come from `getBoundingClientRect()` and
 * the area's own `scrollLeft`/`clientWidth`, so it does not matter how deeply the element is nested or which ancestor is
 * positioned (`offsetLeft` is measured from the nearest positioned ancestor, which is often not the scroll area).
 */
export function centeredScrollLeft(area: { left: number, scrollLeft: number, clientWidth: number }, el: { left: number, width: number }, insetLeft = 0): number {
  // `insetLeft` is a sticky label column on the left: the element is centred in what is left of the area to its right.
  return Math.max(0, el.left - area.left + area.scrollLeft - insetLeft - (area.clientWidth - insetLeft) / 2 + el.width / 2)
}

// ---- Zoom gestures --------------------------------------------------------------------------------------------------

/** Ctrl/Cmd + wheel (a trackpad pinch arrives the same way): scrolling up zooms in. Clamped so one tick cannot jump far. */
export const wheelFactor = (deltaY: number): number => Math.min(2, Math.max(0.5, Math.exp(-deltaY * 0.0025)))
/** Dragging the ruler right zooms in, left zooms out. */
export const dragFactor = (dx: number): number => Math.exp(dx / 160)

/**
 * The scroll position that keeps the same content point under the pointer after the unit width changes.
 * `labelWidth` is a sticky label column at the left of the scroller; `pointerX` is measured from the scroller's left edge.
 */
export function zoomedScrollLeft(scrollLeft: number, pointerX: number, labelWidth: number, oldSize: number, newSize: number): number {
  const unit = (scrollLeft + pointerX - labelWidth) / oldSize
  return Math.max(0, unit * newSize + labelWidth - pointerX)
}

// ---- One zoom shared by every chart of a kind -----------------------------------------------------------------------
// Charts whose columns are dates share one "date zoom" (the width of a date column in the planning board and the monitor
// month view). Other date charts keep their own proportions but follow it, so one drag resizes all of them. Charts whose
// columns are hours share one "time zoom" (pixels per 30-minute slot).

/** A width that is `reference` px when the date zoom is at its default, and scales with it. */
export const followDateZoom = (dateZoom: number, reference: number, min = 1): number =>
  Math.max(min, Math.round(dateZoom * reference / ZOOM.initial))

/** Pixels per 30-minute slot of a whole-day chart (the workbench's day scale) when the date zoom is `dateZoom`: 2 px at the default. */
export const daySlotWidth = (dateZoom: number): number => dateZoom / 88

export const TIME_ZOOM = { min: 8, max: 48, initial: 20 } as const
export const clampTimeZoom = (px: number): number => Math.min(TIME_ZOOM.max, Math.max(TIME_ZOOM.min, Math.round(Number.isFinite(px) ? px : TIME_ZOOM.initial)))
