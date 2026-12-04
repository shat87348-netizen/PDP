/**
 * Follow a pointer drag on the whole window until it ends. A drag ends on release, on a cancelled pointer (the browser took it
 * over, for example for a native drag), when the window loses focus, or when a move arrives with no button held. The last one
 * catches a release the page never saw (over a dialog, outside the window, during another drag): without it the drag would go on
 * with every later mouse move, and a column being resized would keep growing.
 */
export function trackDrag(onMove: (event: PointerEvent) => void, onEnd: () => void = () => {}): () => void {
  let done = false
  const move = (event: PointerEvent) => {
    if (event.buttons === 0) { stop(); return }
    onMove(event)
  }
  function stop() {
    if (done) return
    done = true
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', stop)
    onEnd()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
  return stop
}
