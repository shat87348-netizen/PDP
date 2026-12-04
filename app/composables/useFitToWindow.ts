/** The nearest ancestor that scrolls up and down (the page body), or null when only the window does. */
function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return el
  }
  return null
}

/**
 * Sizes a scrolling chart so that its bottom edge sits at the bottom of the page area (the window, or the page body when it
 * scrolls: the real-time log under the page takes the lower part of the window). The chart then scrolls up and down inside
 * itself, and its horizontal scroll bar (at its bottom edge) is always on screen, however many rows there are. The space above
 * the chart changes with the window width (the toolbar wraps) and with the side panels, so it is measured, not assumed.
 */
export function useFitToWindow(el: Ref<HTMLElement | null>, gap = 16, min = 256) {
  let frame = 0
  const fit = () => {
    frame = 0
    const node = el.value
    if (!node) return
    const top = node.getBoundingClientRect().top
    // The page body's own bottom padding is the gap, so the page itself never needs a scroll bar next to the chart's.
    const body = scrollParent(node)
    const bottom = body ? body.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(body).paddingBottom) || 0) : window.innerHeight
    const next = `${Math.max(min, Math.floor(bottom - top - (body ? 0 : gap)))}px`
    if (node.style.maxHeight !== next) node.style.maxHeight = next // (scrolling the chart itself also lands here: write only a change)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(fit) }

  onMounted(() => {
    const parent = el.value?.parentElement ?? null
    const resize = new ResizeObserver(schedule) // the side panels open and close without the window resizing
    if (parent) resize.observe(parent)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true) // the page may scroll a little: the bottom edge still stays at the window's
    schedule()
    onBeforeUnmount(() => {
      resize.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      if (frame) cancelAnimationFrame(frame)
    })
  })
  watch(el, schedule, { flush: 'post' })
  return { refit: schedule }
}
