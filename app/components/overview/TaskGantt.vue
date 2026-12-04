<script setup lang="ts">
import type { TaskStatus } from '~/types/planning'
import type { GanttGroup } from '~/utils/planning/overview'
import { ZOOM, columnGeometry, followDateZoom } from '~/utils/layout'
import { dayIndex, datesBetween } from '~/utils/planning/time'

const props = defineProps<{ groups: GanttGroup[], start: string, end: string }>()
const { t } = useLocale()
const { today, locateTask, state } = usePlanning()

// The Gantt follows the shared date zoom (28 px per day at the default), so zooming any date chart zooms this one too.
const LABEL_W = 224
const chart = useChartZoom('gantt')
const dateZoom = chart.zoom
const heightZoom = useHeightZoom()
const rowH = computed(() => Math.round(32 * heightZoom.value))
const barTop = computed(() => Math.round(6 * heightZoom.value))
const barH = computed(() => Math.round(20 * heightZoom.value))
const DAY = computed(() => followDateZoom(dateZoom.value, 28))
const scroller = ref<HTMLElement | null>(null)
const zoom = useZoomGestures(scroller, dateZoom, { labelWidth: LABEL_W, height: heightZoom })
const dates = computed(() => datesBetween(props.start, props.end))
// Each day is the shared width times its own scale (set by dragging the border between two columns in any date chart).
const startDay = computed(() => dayIndex(props.start))
const MIN_DAY = 6
const cols = computed(() => columnGeometry(startDay.value, dates.value.length, DAY.value, i => chart.columnScale(dates.value[i]!), MIN_DAY))
const resize = useColumnResize(chart.name, dates, cols, DAY, MIN_DAY)
const width = computed(() => cols.value.total)
/** Left edge of a date, and the right edge of the last day of a bar. */
const left = (date: string) => cols.value.lefts[dayIndex(date) - startDay.value] ?? 0
const right = (date: string) => { const i = dayIndex(date) - startDay.value; return i + 1 < dates.value.length ? cols.value.lefts[i + 1]! : cols.value.total }
const centre = (date: string) => { const i = dayIndex(date) - startDay.value; return (cols.value.lefts[i] ?? 0) + (cols.value.widths[i] ?? 0) / 2 }
const mondays = computed(() => dates.value.flatMap((d, i) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1 ? [cols.value.lefts[i]!] : []))

// Static class names so Tailwind keeps them.
const BAR: Record<TaskStatus, string> = {
  pending_arrangement: 'bg-neutral/30 border-neutral', pending_allocation: 'bg-warning/30 border-warning', pending_dispatch: 'bg-info/30 border-info',
  dispatched: 'bg-secondary/30 border-secondary', running: 'bg-primary/40 border-primary', interrupted: 'bg-warning/30 border-warning',
  succeeded: 'bg-success/30 border-success', failed: 'bg-error/30 border-error', cancelled: 'bg-neutral/20 border-neutral', ended: 'bg-tertiary/30 border-tertiary'
}
// A label on every Monday, and on the 1st of a month unless a Monday label is only a day or two before it.
const showDay = (d: string, i: number) => {
  const weekday = new Date(`${d}T00:00:00Z`).getUTCDay()
  return i === 0 || weekday === 1 || (d.slice(8) === '01' && [5, 6, 0].includes(weekday))
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex justify-end">
      <ZoomControl v-model="dateZoom" v-model:height="heightZoom" :min="ZOOM.min" :max="ZOOM.max" :initial="ZOOM.initial" @step="zoom.zoomBy($event)" />
    </div>
  <div ref="scroller" class="scroll-visible overflow-x-auto border border-default" data-testid="gantt">
    <div class="min-w-max">
      <div class="group/head flex border-b border-default text-[10px] text-muted" :class="zoom.cursor.value" data-testid="gantt-ruler" :title="t('Drag left or right to zoom this chart. Drag up or down to change the height of every chart.')" @pointerdown="zoom.onRulerDown">
        <div class="sticky left-0 z-20 w-56 shrink-0 border-r border-default bg-default px-2 py-1.5 text-xs">{{ t('Task') }}</div>
        <div class="relative h-7 shrink-0" :style="{ width: `${width}px` }">
          <span v-for="(d, i) in dates" v-show="showDay(d, i)" :key="d" class="absolute top-1.5 pl-1" :style="{ left: `${cols.lefts[i]}px` }">{{ d.slice(5) }}</span>
          <div v-for="(d, i) in dates" :key="`h${d}`" class="absolute inset-y-0" :style="{ left: `${cols.lefts[i]}px`, width: `${cols.widths[i]}px` }">
            <ColumnHandle :index="i" :active="resize.resizing.value === i" :label="t('Resize {date}', { date: d })" @begin="resize.begin" @reset="resize.reset" />
          </div>
        </div>
      </div>
      <template v-for="group in groups" :key="group.satellite.id">
        <div class="flex border-b border-default bg-elevated/50">
          <div class="sticky left-0 z-10 w-56 shrink-0 border-r border-default bg-elevated px-2 py-1 text-sm font-medium">{{ group.satellite.name }}</div>
          <div class="shrink-0" :style="{ width: `${width}px` }" />
        </div>
        <div v-for="bar in group.bars" :key="bar.task.id" class="flex border-b border-default last:border-b-0" :data-gantt-task="bar.task.id">
          <button type="button" class="sticky left-0 z-10 flex w-56 shrink-0 items-center gap-2 border-r border-default bg-default px-2 py-1 text-left text-sm hover:bg-elevated" @click="locateTask(bar.task.id)">
            <span class="truncate">{{ bar.task.name }}</span>
          </button>
          <div class="relative shrink-0" :style="{ width: `${width}px`, height: `${rowH}px` }">
            <div v-for="x in mondays" :key="x" class="absolute inset-y-0 w-px bg-(--ui-border)" :style="{ left: `${x}px` }" />
            <div
              class="absolute border"
              :class="BAR[bar.task.status]"
              :style="{ left: `${left(bar.start)}px`, width: `${right(bar.end) - left(bar.start)}px`, top: `${barTop}px`, height: `${barH}px` }"
              :title="`${bar.task.name} · ${bar.start} → ${bar.end} · ${bar.task.equipment}`"
            />
            <div v-if="dates.includes(today)" class="absolute inset-y-0 w-px bg-primary" :style="{ left: `${centre(today)}px` }" />
          </div>
        </div>
        <div v-if="group.unscheduled.length" class="flex border-b border-default last:border-b-0">
          <div class="sticky left-0 z-10 flex w-56 shrink-0 flex-wrap gap-1 border-r border-default bg-default px-2 py-1 text-xs text-muted">
            <span class="w-full">{{ t('Not scheduled') }}</span>
            <button v-for="t in group.unscheduled" :key="t.id" type="button" class="underline" @click="locateTask(t.id)">{{ t.name }}</button>
          </div>
          <div class="shrink-0" :style="{ width: `${width}px` }" />
        </div>
      </template>
    </div>
    </div>
  </div>
</template>
