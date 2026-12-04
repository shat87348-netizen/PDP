import { MIN_COLUMN, dragEdge, type Columns } from '~/utils/layout'
import { trackDrag } from '~/utils/drag'

/**
 * The drag handle on the right border of a date column. Dragging it changes the width of that column only: the column to its
 * right (and every other) keeps its width, and the chart simply gets wider or narrower. The result is saved per date for this
 * chart only; double-clicking the handle puts the column back to the chart's width.
 */
export function useColumnResize(chart: string, dates: Ref<string[]>, columns: Ref<Columns>, columnWidth: Ref<number>, minWidth: number = MIN_COLUMN) {
  const { patchColumns } = usePlanning()
  /** Index of the column whose border is being dragged, or null. */
  const resizing = ref<number | null>(null)
  let suppressClick = false

  function begin(event: PointerEvent, index: number) {
    if (event.button !== 0 || index < 0 || index >= dates.value.length) return
    const date = dates.value[index]!
    const startX = event.clientX
    const width = columns.value.widths[index]!
    resizing.value = index
    trackDrag(
      (e) => { patchColumns(chart, { [date]: dragEdge(width, e.clientX - startX, minWidth) / columnWidth.value }) },
      () => {
        resizing.value = null
        suppressClick = true
        setTimeout(() => { suppressClick = false }, 80)
      }
    )
  }

  function reset(index: number) {
    const date = dates.value[index]
    if (date) patchColumns(chart, { [date]: null })
  }

  /** True once after a border drag, so a header button under the pointer does not also count it as a click. */
  const consumeClick = (): boolean => { const was = suppressClick; suppressClick = false; return was }

  return { begin, reset, resizing, consumeClick }
}
