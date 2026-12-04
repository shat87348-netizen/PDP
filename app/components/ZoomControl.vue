<script setup lang="ts">
import { HEIGHT_ZOOM } from '~/utils/layout'

const size = defineModel<number>({ required: true })
/** When given, a second slider changes the height of every chart. */
const height = defineModel<number | undefined>('height')
const props = defineProps<{ min: number, max: number, initial: number, step?: number }>()
const emit = defineEmits<{ step: [factor: number] }>()
const { t } = useLocale()
</script>

<template>
  <div class="flex items-center gap-1.5" :title="height !== undefined ? t('Drag the date ruler left or right to zoom this chart, up or down to change the height of every chart, or hold Ctrl/⌘ and scroll (or pinch) to zoom this chart.') : t('Drag the date ruler left or right, or hold Ctrl/⌘ and scroll (or pinch), to zoom')">
    <UButton icon="i-lucide-zoom-out" color="neutral" variant="ghost" size="xs" :aria-label="t('Zoom out')" :disabled="size <= props.min" @click="emit('step', 1 / 1.25)" />
    <USlider v-model="size" :min="props.min" :max="props.max" :step="props.step ?? 4" size="xs" class="w-24" :aria-label="t('Zoom')" />
    <UButton icon="i-lucide-zoom-in" color="neutral" variant="ghost" size="xs" :aria-label="t('Zoom in')" :disabled="size >= props.max" @click="emit('step', 1.25)" />
    <UButton icon="i-lucide-scan" color="neutral" variant="ghost" size="xs" :aria-label="t('Reset zoom')" :disabled="size === props.initial" @click="size = props.initial" />
    <template v-if="height !== undefined">
      <span class="mx-1 h-4 w-px bg-border" />
      <UIcon name="i-lucide-move-vertical" class="size-3.5 text-muted" :title="t('Height of every chart')" />
      <USlider v-model="height" :min="HEIGHT_ZOOM.min" :max="HEIGHT_ZOOM.max" :step="0.05" size="xs" class="w-20" :aria-label="t('Height of every chart')" data-testid="height-slider" />
      <UButton icon="i-lucide-rotate-ccw" color="neutral" variant="ghost" size="xs" :aria-label="t('Reset height')" :disabled="height === HEIGHT_ZOOM.initial" @click="height = HEIGHT_ZOOM.initial" />
    </template>
  </div>
</template>
