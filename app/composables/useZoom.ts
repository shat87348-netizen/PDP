import { trackDrag } from '~/utils/drag'
import { clampHeightZoom, clampTimeZoom, clampZoom, dragFactor, HEIGHT_ZOOM, TIME_ZOOM, wheelFactor, zoomedScrollLeft, ZOOM } from '~/utils/layout'

/**
 * A zoom level shared by every chart that asks for the same `key`, and remembered between visits (a cookie, so it is
 * right on first paint). The value lives in shared state, so changing it in one chart changes all of them at once.
 */
export function useZoomLevel(key: string, initial: number = ZOOM.initial, clamp: (n: number) => number = clampZoom) {
  const saved = useCookie<number>(`zoom-${key}`, { default: () => initial, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const shared = useState<number>(`zoom:${key}`, () => clamp(Number(saved.value) || initial))
  watch(shared, (value) => { saved.value = value })
  return computed<number>({
    get: () => clamp(shared.value),
    set: (value) => { shared.value = clamp(value) }
  })
}

/** Width of a date column: shared by the planning board, the monitor month view and every other date chart. */
export const useDateZoom = () => useZoomLevel('date')
/** Pixels per 30-minute slot: shared by the monitor day view and the workbench timeline. */
export const useTimeZoom = () => useZoomLevel('time', TIME_ZOOM.initial, clampTimeZoom)

/** The height of every chart (block, lane and row heights): one value, changed by dragging any chart's header up or down. */
export const useHeightZoom = () => useZoomLevel('height', HEIGHT_ZOOM.initial, clampHeightZoom)

/**
 * One date chart's own zoom: the width of its date columns, and the widths of its individual columns. Nothing here is shared:
 * zooming or resizing this chart leaves every other chart as it is.
 */
export function useChartZoom(name: string) {
  const { state, setChartZoomWidth } = usePlanning()
  const zoom = computed<number>({
    get: () => clampZoom(state.value.layout.chartZoom?.[name] ?? ZOOM.initial),
    set: value => setChartZoomWidth(name, value)
  })
  /** The scale of one date's column in this chart (1 = the chart's own width). */
  const columnScale = (date: string): number => state.value.layout.chartColumns?.[name]?.[date] ?? 1
  return { name, zoom, columnScale }
}

interface Options {
  /** The height shared by every chart: dragging the ruler up or down changes it (a sideways drag changes the width). */
  height?: Ref<number>
  /** Width of a sticky label column at the left of the scroller. */
  labelWidth?: number
  clamp?: (n: number) => number
}

/**
 * Zoom gestures for a horizontally scrolling timeline: drag the date ruler (right = zoom in), Ctrl/Cmd + wheel or a
 * trackpad pinch, or call `zoomBy`. The date under the pointer stays where it is.
 */
export function useZoomGestures(scroller: Ref<HTMLElement | null>, size: Ref<number>, options: Options = {}) {
  const labelWidth = options.labelWidth ?? 0
  const clamp = options.clamp ?? clampZoom
  const dragging = ref(false)
  /** Which way the current drag goes: sideways changes the width, up or down the height (every chart). */
  const axis = ref<'x' | 'y' | null>(null)
  /** The pointer's cursor on the ruler: it says what the drag is doing. */
  const cursor = computed(() => !dragging.value ? (options.height ? 'cursor-move' : 'cursor-col-resize') : axis.value === 'y' ? 'cursor-ns-resize' : 'cursor-ew-resize')
  let suppressClick = false

  async function setSize(next: number, scrollLeft: number) {
    size.value = clamp(next)
    await nextTick()
    if (scroller.value) scroller.value.scrollLeft = scrollLeft
  }

  function zoomBy(factor: number, clientX?: number) {
    const el = scroller.value
    if (!el) { size.value = clamp(size.value * factor); return }
    const next = clamp(size.value * factor)
    if (next === size.value) return
    const pointerX = (clientX ?? el.getBoundingClientRect().left + el.clientWidth / 2) - el.getBoundingClientRect().left
    void setSize(next, zoomedScrollLeft(el.scrollLeft, pointerX, labelWidth, size.value, next))
  }

  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault() // otherwise the browser zooms the whole page
    zoomBy(wheelFactor(event.deltaY), event.clientX)
  }
  watch(scroller, (el, previous) => {
    previous?.removeEventListener('wheel', onWheel)
    el?.addEventListener('wheel', onWheel, { passive: false })
  }, { immediate: true, flush: 'post' })
  onBeforeUnmount(() => scroller.value?.removeEventListener('wheel', onWheel))

  /**
   * Put on the date ruler. Dragging sideways zooms this chart's width (right = zoom in); with `options.height`, dragging up or
   * down changes the height of every chart (down = taller). The direction is decided by the first movement and kept until
   * the pointer is released. A drag swallows the click that follows it (see `consumeClick`).
   */
  function onRulerDown(event: PointerEvent) {
    const el = scroller.value
    if (event.button !== 0 || !el) return
    const startX = event.clientX
    const startY = event.clientY
    const startSize = size.value
    const startHeight = options.height?.value ?? 1
    const startScroll = el.scrollLeft
    const pointerX = startX - el.getBoundingClientRect().left
    let active = false
    const move = (e: PointerEvent) => {
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      if (!active) {
        if (Math.hypot(dx, dy) < 4) return
        active = true
        dragging.value = true
        axis.value = options.height && Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
      }
      if (axis.value === 'y') { if (options.height) options.height.value = startHeight * dragFactor(dy); return }
      const next = clamp(startSize * dragFactor(dx))
      void setSize(next, zoomedScrollLeft(startScroll, pointerX, labelWidth, startSize, next))
    }
    trackDrag(move, () => {
      dragging.value = false
      axis.value = null
      if (active) { suppressClick = true; setTimeout(() => { suppressClick = false }, 80) }
    })
  }

  /** True once after a ruler drag, so the header button under the pointer does not also trigger its click. */
  const consumeClick = (): boolean => { const was = suppressClick; suppressClick = false; return was }

  return { zoomBy, onRulerDown, consumeClick, dragging, axis, cursor }
}
