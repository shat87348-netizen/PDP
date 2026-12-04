<script setup lang="ts">
import { dragFactor } from '~/utils/layout'

/**
 * The grip at the bottom edge of a chart: dragging it up or down changes the height of every chart (lanes and rows, never the
 * task blocks). It shows when the pointer is over it. Double-click puts the height back.
 */
const { t } = useLocale()
const height = useHeightZoom()
const dragging = ref(false)

function begin(event: PointerEvent) {
  if (event.button !== 0) return
  const startY = event.clientY
  const start = height.value
  dragging.value = true
  const move = (e: PointerEvent) => { height.value = start * dragFactor(e.clientY - startY) }
  const end = () => {
    dragging.value = false
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
}
</script>

<template>
  <span
    role="separator"
    aria-orientation="horizontal"
    data-testid="height-handle"
    :title="t('Drag up or down to change the height of every chart. Double-click to reset it.')"
    :aria-label="t('Chart height')"
    class="absolute bottom-0 left-1/2 z-20 flex h-4 w-9 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center bg-elevated/80 text-muted opacity-0 transition-opacity hover:opacity-100"
    :class="dragging && '!opacity-100'"
    @pointerdown.stop.prevent="begin"
    @dblclick.stop="height = 1"
  >
    <UIcon name="i-lucide-chevrons-up-down" class="size-3.5" />
  </span>
</template>
