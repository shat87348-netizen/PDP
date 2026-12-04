<script setup lang="ts">
/** The border handle between two date columns (see useColumnResize). Shows while the pointer is over the header row. */
defineProps<{ index: number, active: boolean, label: string }>()
const emit = defineEmits<{ begin: [event: PointerEvent, index: number], reset: [index: number] }>()
const { t } = useLocale()
</script>

<template>
  <span
    role="separator"
    aria-orientation="vertical"
    :aria-label="label"
    :title="t('Drag to resize this column. Double-click to reset it.')"
    data-testid="column-handle"
    class="absolute inset-y-0 right-0 z-10 flex w-2.5 translate-x-1/2 cursor-col-resize touch-none items-center justify-center opacity-0 transition-opacity hover:opacity-100 group-hover/head:opacity-70"
    :class="active && '!opacity-100'"
    @pointerdown.stop.prevent="emit('begin', $event, index)"
    @click.stop
    @dblclick.stop="emit('reset', index)"
  >
    <span class="h-5 w-1 bg-primary" />
  </span>
</template>
