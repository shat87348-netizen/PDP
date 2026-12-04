<script setup lang="ts">
import { trackDrag } from '~/utils/drag'
import type { MonitorPlan } from '~/types/planning'
import { COMPACT_BLOCK, MIN_COLUMN, ZOOM, centeredScrollLeft, columnGeometry, densityFor, dragEdge, layoutLane, locateColumn, type LaneItem } from '~/utils/layout'
import { cellsBySatellite, monthDates } from '~/utils/planning/monitor'
import { monthEdges } from '~/utils/arrows'
import { isWorkingDay } from '~/utils/planning/schedule'
import { dayIndex, weekdayOf } from '~/utils/planning/time'

const props = defineProps<{ plan: MonitorPlan, date: string }>()
const emit = defineEmits<{ openDay: [date: string] }>()

const LABEL_W = 128
const { t, weekday: weekdayName } = useLocale()
const { today, state, calendar, selectedTaskId, patchColumns } = usePlanning()
const { place, treeDrag } = useMonitorEdit()
const dates = computed(() => monthDates(props.date))
const treeOpen = useState('monitor:tree-open', () => false)
const { showDayLinks } = useDisplayOptions()
// Dashed arrows join the daily blocks of one task; the setting hides them (prerequisite arrows stay).
const edges = computed(() => monthEdges(props.plan).filter(e => showDayLinks.value || !e.dashed))
const working = (d: string) => isWorkingDay(dayIndex(d), state.value.strategy, calendar)
const weekday = (d: string) => weekdayName(weekdayOf(dayIndex(d)))

// Zoom: the width of one date column. Drag the date ruler, Ctrl/Cmd + scroll, or use the slider.
const scroller = ref<HTMLElement | null>(null)
const chart = useChartZoom('monitor')
const colW = chart.zoom
const heightZoom = useHeightZoom()
// Cards keep one fixed size and text whatever the zoom; the height only makes the lane taller or shorter.
useFitToWindow(scroller) // the chart ends at the bottom of the window, so its scroll bar is always in view
const zoom = useZoomGestures(scroller, colW, { labelWidth: LABEL_W, height: heightZoom })
const rangeStartDay = computed(() => dayIndex(dates.value[0]!))
// Every date column is the shared width times its own scale (set by dragging the border between two columns).
const cols = computed(() => columnGeometry(rangeStartDay.value, dates.value.length, colW.value, i => chart.columnScale(dates.value[i]!)))
const resize = useColumnResize(chart.name, dates, cols, colW)

// The zoom handle in the corner of a day cell: drag sideways to make that day's column wider or narrower, up or down to make that
// satellite's lane taller or shorter (for when a day holds many tasks). Double-click puts both back.
const laneMin = useState<Record<string, number>>('monitor:lane-min', () => ({}))
const hover = ref<{ lane: string, index: number } | null>(null)
const zooming = ref(false)
function trackCell(event: PointerEvent, lane: string) {
  if (zooming.value) return
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  hover.value = { lane, index: locateColumn(event.clientX - box.left, cols.value).index }
}
function beginCellZoom(event: PointerEvent, lane: { satellite: { id: string }, height: number }, index: number) {
  if (event.button !== 0) return
  const date = dates.value[index]!
  const startX = event.clientX
  const startY = event.clientY
  const width = cols.value.widths[index]!
  const height = lane.height
  zooming.value = true
  trackDrag((e) => {
    patchColumns(chart.name, { [date]: dragEdge(width, e.clientX - startX, MIN_COLUMN) / colW.value })
    laneMin.value = { ...laneMin.value, [lane.satellite.id]: Math.min(1200, Math.max(48, Math.round(height + e.clientY - startY))) }
  }, () => { zooming.value = false })
}
function resetCellZoom(laneId: string, index: number) {
  patchColumns(chart.name, { [dates.value[index]!]: null })
  const { [laneId]: _gone, ...rest } = laneMin.value
  laneMin.value = rest
}

// Each satellite is a free lane: cards sit under their date, and in edit mode can be dragged to any height.
const { matches } = useSatelliteFilter()
const lanes = computed(() => props.plan.satellites.filter(s => matches(s, props.plan.tasks.filter(t => t.satelliteId === s.id))).map((satellite) => {
  const cells = cellsBySatellite(props.plan, satellite.id, today.value)
  const flat = dates.value.flatMap(d => cells.get(d) ?? [])
  const items = flat.map<LaneItem>((cell) => {
    const key = `${cell.task.id}:${cell.date}`
    const saved = state.value.layout.monitor[key] ?? state.value.layout.monitor[cell.task.id]
    const day = dayIndex(cell.date)
    return { id: key, day, pos: saved === undefined ? null : { dayFrac: saved.dayFrac ?? day + 0.5, y: saved.y } }
  })
  const layout = layoutLane(items, cols.value, laneMin.value[satellite.id] ?? 96, laneMin.value[satellite.id] ? 1 : heightZoom.value, COMPACT_BLOCK)
  return { satellite, cells: new Map(flat.map(c => [`${c.task.id}:${c.date}`, c])), placed: layout.placed, height: layout.height }
}))

async function scrollTo(date: string) {
  await nextTick()
  const box = scroller.value
  const col = box?.querySelector<HTMLElement>(`[data-testid="month-header"] [data-date="${date}"]`)
  if (box && col) box.scrollLeft = centeredScrollLeft({ left: box.getBoundingClientRect().left, scrollLeft: box.scrollLeft, clientWidth: box.clientWidth }, col.getBoundingClientRect(), LABEL_W)
}
watch(() => props.date, d => scrollTo(d))
onMounted(() => scrollTo(props.date))

// Dropping a task from the tree: the lane and the date under the pointer decide where it goes.
function onTreeDrop(event: DragEvent, satelliteId: string) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const index = locateColumn(event.clientX - box.left, cols.value).index
  place(satelliteId, dates.value[index]!, null)
}

// A day opens by clicking an empty spot of its column (never by scrolling: that would fight with the scroll bars). A press that
// moved is a drag (a selection box in edit mode, a block being moved), not a click.
let pressedAt: { x: number, y: number } | null = null
const pressBlank = (event: PointerEvent) => { pressedAt = { x: event.clientX, y: event.clientY } }
function openBlank(event: MouseEvent, d: string) {
  const from = pressedAt
  pressedAt = null
  if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 5) return
  emit('openDay', d)
}
</script>

<template>
  <div class="space-y-2">
    <!-- One row: search, frequently used satellites, task tree and zoom. The tree floats over the chart (it does not push it
         down): locate a task, or (in edit mode) drag one onto a satellite row. -->
    <SatelliteFilterBar inline>
      <UButton color="neutral" :variant="treeOpen ? 'solid' : 'outline'" size="sm" icon="i-lucide-list-tree" :label="t('Task tree')" :aria-expanded="treeOpen" data-testid="task-tree-toggle" @click="treeOpen = !treeOpen" />
      <div
        v-if="treeOpen"
        class="absolute left-0 top-full z-50 mt-1 max-h-[60vh] w-[min(92vw,52rem)] overflow-auto border border-default bg-default p-3 transition-opacity"
        :class="treeDrag && 'pointer-events-none opacity-0'" data-testid="task-tree"
      >
        <div class="mb-2 flex items-center justify-between">
          <span class="text-sm font-medium">{{ t('Task tree') }}</span>
          <UButton color="neutral" variant="ghost" size="xs" icon="i-lucide-x" :aria-label="t('Close')" @click="treeOpen = false" />
        </div>
        <MonitorTaskTree />
      </div>
      <ZoomControl class="ml-auto" v-model="colW" v-model:height="heightZoom" :min="ZOOM.min" :max="ZOOM.max" :initial="ZOOM.initial" @step="zoom.zoomBy($event)" />
    </SatelliteFilterBar>
    <p v-if="!lanes.length" class="text-sm text-muted">{{ t('No satellites match.') }}</p>
    <div class="relative">
      <HeightHandle />
      <div ref="scroller" class="scroll-visible max-h-[max(16rem,calc(100dvh-14rem))] overflow-auto border border-default" data-testid="month-view" data-arrow-clip :data-arrow-clip-inset-left="LABEL_W">
        <div :style="{ width: `${LABEL_W + cols.total}px` }">
          <div class="group/head sticky top-0 z-40 flex border-b border-default bg-default" :class="zoom.cursor.value" data-testid="month-header" :title="t('Drag left or right to zoom this chart. Drag up or down to change the height of every chart.')" @pointerdown="zoom.onRulerDown">
            <div class="sticky left-0 z-20 shrink-0 border-r border-default bg-default px-2 py-1.5 text-xs text-muted" :style="{ width: `${LABEL_W}px` }">{{ t('Satellite') }}</div>
            <div v-for="(d, i) in dates" :key="d" class="relative shrink-0" :style="{ width: `${cols.widths[i]}px` }">
              <div
                :data-date="d"
                class="size-full overflow-hidden border-r border-default px-1.5 py-1.5 text-left text-xs"
                :class="[d === today ? 'bg-primary/10 font-semibold text-primary' : 'text-muted', !working(d) && 'bg-elevated/60']"
              >{{ densityFor(cols.widths[i]!) === 'mini' ? d.slice(8) : `${weekday(d)} ${d.slice(8)}` }}</div>
              <ColumnHandle :index="i" :active="resize.resizing.value === i" :label="t('Resize {date}', { date: d })" @begin="resize.begin" @reset="resize.reset" />
            </div>
          </div>
          <div v-for="lane in lanes" :key="lane.satellite.id" class="flex border-b border-default last:border-b-0">
            <div class="sticky left-0 z-30 shrink-0 border-r border-default bg-default px-2 py-2 text-sm font-medium" :style="{ width: `${LABEL_W}px` }">{{ lane.satellite.name }}</div>
            <div
              class="relative shrink-0"
              :style="{ width: `${cols.total}px`, height: `${lane.height}px` }"
              data-lane-canvas
              :data-lane="lane.satellite.id"
              @dragover.prevent
              @drop.prevent="onTreeDrop($event, lane.satellite.id)"
              @pointermove="trackCell($event, lane.satellite.id)"
              @pointerleave="!zooming && (hover = null)"
            >
              <div
                v-for="(d, i) in dates" :key="d" :data-date="d" :data-lane="lane.satellite.id"
                class="absolute inset-y-0 cursor-pointer border-r border-default hover:bg-elevated/40"
                :class="[!working(d) && 'bg-elevated/60', treeDrag && 'outline-dashed -outline-offset-2 outline-primary/40 hover:bg-primary/10']"
                :style="{ left: `${cols.lefts[i]}px`, width: `${cols.widths[i]}px` }"
                :title="t('Click an empty spot to open this day')"
                @pointerdown="pressBlank"
                @click="openBlank($event, d)"
              />
              <span
                v-if="hover?.lane === lane.satellite.id"
                role="button"
                class="absolute z-[28] flex size-5 cursor-nwse-resize touch-none items-center justify-center border border-default bg-default text-muted hover:text-primary"
                :style="{ left: `${cols.lefts[hover.index]! + cols.widths[hover.index]! - 22}px`, top: '2px' }"
                :title="t('Drag to zoom this day. Double-click to reset it.')"
                data-testid="cell-zoom"
                @pointerdown.stop.prevent="beginCellZoom($event, lane, hover.index)"
                @click.stop
                @dblclick.stop="resetCellZoom(lane.satellite.id, hover.index)"
              ><UIcon name="i-lucide-move-diagonal-2" class="size-3.5" /></span>
              <div
                v-for="p in lane.placed" :key="p.id"
                class="absolute"
                :data-free="p.free"
                :style="{ left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` }"
              >
                <MonitorTaskCard v-if="lane.cells.get(p.id)" :cell="lane.cells.get(p.id)!" fill />
              </div>
            </div>
          </div>
        </div>
      </div>
      <ArrowLayer :edges="edges" :highlight="selectedTaskId" />
    </div>
  </div>
</template>
