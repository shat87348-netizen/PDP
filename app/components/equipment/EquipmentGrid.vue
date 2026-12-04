<script setup lang="ts">
import { ZOOM, columnGeometry, followDateZoom } from '~/utils/layout'
import { deviceNames, deviceRow, windowDates } from '~/utils/planning/overview'
import { dayIndex, weekdayOf } from '~/utils/planning/time'

const props = defineProps<{ start: string, weeks: number, compact?: boolean }>()

const { t, weekdayShort } = useLocale()
const { state, calendar, today, locateTask } = usePlanning()

const dates = computed(() => windowDates(props.start, props.weeks))
const rows = computed(() => deviceNames(state.value.tasks, calendar).map(device => ({
  device,
  cells: deviceRow(state.value.tasks, calendar, state.value, device, dates.value),
  idle: !state.value.tasks.some(t => t.equipment === device && t.segments.length && t.status !== 'cancelled')
})))
// Day columns are 48 px (compact) or 64 px wide at the default zoom; this chart's zoom is its own, and the height is shared.
const LABEL_W = 112
const chart = useChartZoom(`equipment:${props.compact ? 'overview' : 'page'}`)
const dateZoom = chart.zoom
const heightZoom = useHeightZoom()
const rowMin = computed(() => Math.round(48 * heightZoom.value))
const colPx = computed(() => followDateZoom(dateZoom.value, props.compact ? 48 : 64, 14))
// Each day is that width times its own scale (set by dragging the border between two columns in any date chart).
const MIN_CELL = 14
const cols = computed(() => columnGeometry(dayIndex(dates.value[0]!), dates.value.length, colPx.value, i => chart.columnScale(dates.value[i]!), MIN_CELL))
const resize = useColumnResize(chart.name, dates, cols, colPx, MIN_CELL)
const scroller = ref<HTMLElement | null>(null)
const zoom = useZoomGestures(scroller, dateZoom, { labelWidth: LABEL_W, height: heightZoom })
const weekday = (d: string) => weekdayShort(weekdayOf(dayIndex(d)))
const hhmm = (slot: number) => { const w = slot % 48; return `${String(Math.floor(w / 2)).padStart(2, '0')}:${w % 2 ? '30' : '00'}` }
</script>

<template>
  <div class="space-y-2">
    <div class="flex justify-end">
      <ZoomControl v-model="dateZoom" v-model:height="heightZoom" :min="ZOOM.min" :max="ZOOM.max" :initial="ZOOM.initial" @step="zoom.zoomBy($event)" />
    </div>
  <div ref="scroller" class="scroll-visible overflow-x-auto border border-default" data-testid="equipment-grid">
    <div class="min-w-max">
      <div class="group/head flex border-b border-default text-xs" :class="zoom.cursor.value" data-testid="equipment-ruler" :title="t('Drag left or right to zoom this chart. Drag up or down to change the height of every chart.')" @pointerdown="zoom.onRulerDown">
        <div class="sticky left-0 z-20 w-28 shrink-0 border-r border-default bg-default px-2 py-1.5 text-muted">{{ t('Device') }}</div>
        <div v-for="(d, i) in dates" :key="d" class="relative shrink-0" :style="{ width: `${cols.widths[i]}px` }">
          <div :data-date="d" class="size-full overflow-hidden border-r border-default px-1 py-1 text-center" :class="d === today ? 'bg-primary/10 font-semibold text-primary' : 'text-muted'">
            <div>{{ weekday(d) }}</div>
            <div class="text-default" :class="d === today && 'text-primary'">{{ d.slice(8) }}<span v-if="d.slice(8) === '01' || d === dates[0]" class="block text-[10px] font-normal text-muted">{{ d.slice(5, 7) }}/</span></div>
          </div>
          <ColumnHandle :index="i" :active="resize.resizing.value === i" :label="t('Resize {date}', { date: d })" @begin="resize.begin" @reset="resize.reset" />
        </div>
      </div>
      <div v-for="row in rows" :key="row.device" class="flex border-b border-default last:border-b-0" :data-device-row="row.device">
        <div class="sticky left-0 z-10 flex w-28 shrink-0 items-start gap-1 border-r border-default bg-default px-2 py-2 text-sm">
          <span class="truncate">{{ row.device }}</span>
          <UBadge v-if="row.idle" size="sm" color="neutral" variant="subtle" :label="t('Idle')" />
        </div>
        <div
          v-for="(cell, j) in row.cells" :key="cell.date" :data-date="cell.date"
          class="shrink-0 space-y-1 overflow-hidden border-r border-default p-1 last:border-r-0"
          :class="[!cell.working && 'bg-elevated/70', cell.overlap && 'bg-error/10']"
              :style="{ width: `${cols.widths[j]}px`, minHeight: `${rowMin}px`, ...(cell.maintenance ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 5px, var(--ui-error) 5px 6px)' } : {}) }"
          :title="cell.maintenance ? t(cell.maintenance) : (cell.working ? undefined : t('Non-working day'))"
        >
          <button
            v-for="entry in cell.entries" :key="`${entry.task.id}:${entry.start}`" type="button"
            :data-task="entry.task.id"
            class="block w-full truncate border px-1 py-0.5 text-left text-[11px] leading-tight hover:brightness-95"
            :class="cell.overlap ? 'border-error bg-error/20' : 'border-primary bg-primary/15'"
            :title="`${entry.task.name} · ${hhmm(entry.start)}–${entry.end % 48 === 0 ? '24:00' : hhmm(entry.end)}`"
            @click="locateTask(entry.task.id)"
          >{{ entry.task.name }}</button>
        </div>
      </div>
    </div>
    <div class="flex flex-wrap gap-3 border-t border-default px-2 py-1.5 text-xs text-muted">
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 border border-primary bg-primary/15" />{{ t('Assigned') }}</span>
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 border border-error" style="background-image: repeating-linear-gradient(135deg, transparent 0 3px, var(--ui-error) 3px 4px)" />{{ t('Maintenance') }}</span>
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 border border-default bg-elevated" />{{ t('Non-working') }}</span>
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 border border-error bg-error/20" />{{ t('Overlap') }}</span>
    </div>
    </div>
  </div>
</template>
