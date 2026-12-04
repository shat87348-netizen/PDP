<script setup lang="ts">
import type { MonitorPlan, TestTask } from '~/types/planning'
import { hasFeedbackDialog } from '~/utils/planning/feedback'
import { isMonitorMovable } from '~/utils/planning/monitorEdit'
import { TIME_ZOOM, clampTimeZoom } from '~/utils/layout'
import { dayEdges } from '~/utils/arrows'
import { isNotExecuted } from '~/utils/planning/monitor'
import { SLOTS_PER_DAY, dateOf, dayIndex, dayOfSlot, formatSlot } from '~/utils/planning/time'
import { PlanningError } from '~/utils/planning/tasks'

const props = defineProps<{ plan: MonitorPlan, date: string }>()

const LABEL_W = 128
const { t } = useLocale()
const { today, selectedTaskId, selectedDay, controls, state, setMonitorPos } = usePlanning()
const { editMode, move, place, treeDrag, fail } = useMonitorEdit()
const feedbackTaskId = useState<string | null>('monitor:feedback-task', () => null)

const edges = computed(() => dayEdges(props.plan, props.date))
// Zoom: pixels per 30-minute slot. Drag the hour ruler, Ctrl/Cmd + scroll, or use the slider.
const PX = useTimeZoom()
const LANE_H = 52
const origin = computed(() => dayIndex(props.date) * SLOTS_PER_DAY)

interface Bar { task: TestTask, start: number, end: number, lane: number, y: number }
const lanes = computed(() => props.plan.satellites.map((satellite) => {
  const bars: Bar[] = []
  for (const task of props.plan.tasks) {
    if (task.satelliteId !== satellite.id || task.status === 'cancelled') continue
    for (const seg of task.segments) {
      if (dateOf(dayOfSlot(seg.start)) === props.date) bars.push({ task, start: seg.start, end: seg.end, lane: 0, y: 0 })
    }
  }
  bars.sort((a, b) => a.start - b.start)
  const ends: number[] = []
  for (const bar of bars) {
    let lane = ends.findIndex(e => e <= bar.start)
    if (lane < 0) lane = ends.length
    ends[lane] = bar.end
    bar.lane = lane
    // Stacked by default; in edit mode a bar can be dragged to any height and that is remembered.
    bar.y = state.value.layout.monitor[`${bar.task.id}:${props.date}:day`]?.y ?? lane * LANE_H + 4
  }
  const height = Math.max(Math.max(1, ends.length) * LANE_H + 4, ...bars.map(b => b.y + LANE_H - 2))
  return { satellite, bars, height }
}))

const hhmm = (slot: number) => formatSlot(slot).slice(11)
const label = (bar: Bar) => `${hhmm(bar.start)}–${bar.end % SLOTS_PER_DAY === 0 ? '24:00' : hhmm(bar.end)}`
const overdue = (task: TestTask) => props.date < today.value && isNotExecuted(task)
const isHead = (task: TestTask) => props.date === today.value && !!controls.value.get(task.id)?.actions.length

// Edit mode: drag a bar sideways to move the task in 30-minute steps.
interface Drag { key: string, startX: number, startY: number, dx: number, dy: number, active: boolean }
const drag = ref<Drag | null>(null)
let suppressClick = false
const editable = (task: TestTask) => editMode.value && isMonitorMovable(task)
const snapped = (d: Drag) => Math.round(d.dx / PX.value)

function onPointerDown(event: PointerEvent, bar: Bar) {
  if (!editable(bar.task) || event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  drag.value = { key: `${bar.task.id}:${bar.start}`, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, active: false }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function onPointerMove(event: PointerEvent) {
  const d = drag.value
  if (!d) return
  d.dx = event.clientX - d.startX
  d.dy = event.clientY - d.startY
  if (!d.active && Math.hypot(d.dx, d.dy) > 4) d.active = true
}
function onPointerUp(bar: Bar) {
  const d = drag.value
  drag.value = null
  if (!d?.active) return
  suppressClick = true
  // Sideways: the task moves in 30-minute steps. Up or down: only where the bar sits in its row changes.
  try {
    const steps = snapped(d)
    if (steps !== 0 && !move(bar.task.id, steps)) return
    if (Math.abs(d.dy) >= 1) setMonitorPos(`${bar.task.id}:${props.date}:day`, bar.y + d.dy)
  } catch (error) { fail(error, t('Cannot move {id}', { id: bar.task.id })) }
}
const cancelDrag = () => { drag.value = null }
function onEsc(event: KeyboardEvent) { if (event.key === 'Escape') cancelDrag() }
onMounted(() => window.addEventListener('keydown', onEsc))
onBeforeUnmount(() => window.removeEventListener('keydown', onEsc))
const isDragging = (bar: Bar) => !!drag.value?.active && drag.value.key === `${bar.task.id}:${bar.start}`
const barLeft = (bar: Bar) => (bar.start - origin.value) * PX.value + (isDragging(bar) ? snapped(drag.value!) * PX.value : 0)
const barTop = (bar: Bar) => Math.max(0, bar.y + (isDragging(bar) ? drag.value!.dy : 0))

// Dropping a task from the tree: the horizontal position is the earliest 30-minute start.
function onDropTask(event: DragEvent, satelliteId: string) {
  const x = event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left
  place(satelliteId, props.date, Math.min(SLOTS_PER_DAY - 1, Math.max(0, Math.floor(x / PX.value))))
}

function activate(task: TestTask) {
  if (suppressClick) { suppressClick = false; return }
  selectedTaskId.value = task.id
  selectedDay.value = props.date
  if (hasFeedbackDialog(task)) feedbackTaskId.value = task.id
}

const scroller = ref<HTMLElement | null>(null)
useFitToWindow(scroller) // the chart ends at the bottom of the window, so its scroll bar is always in view
const zoom = useZoomGestures(scroller, PX, { labelWidth: LABEL_W, clamp: clampTimeZoom })
onMounted(() => { if (scroller.value) scroller.value.scrollLeft = 8 * 2 * PX.value - 20 })
</script>

<template>
  <div class="space-y-2">
    <div class="flex justify-end">
      <ZoomControl v-model="PX" :min="TIME_ZOOM.min" :max="TIME_ZOOM.max" :initial="TIME_ZOOM.initial" :step="1" @step="zoom.zoomBy($event)" />
    </div>
    <div class="relative">
      <div ref="scroller" class="scroll-visible max-h-[max(16rem,calc(100dvh-14rem))] overflow-auto border border-default" data-testid="day-view" data-arrow-clip :data-arrow-clip-inset-left="LABEL_W">
        <div :style="{ width: `${LABEL_W + SLOTS_PER_DAY * PX}px` }">
          <div class="sticky top-0 z-40 flex border-b border-default bg-default" :class="zoom.dragging.value ? 'cursor-ew-resize' : 'cursor-col-resize'" data-testid="day-ruler" :title="t('Drag left or right to zoom')" @pointerdown="zoom.onRulerDown">
            <div class="sticky left-0 z-20 shrink-0 border-r border-default bg-default px-2 py-1.5 text-xs text-muted" :style="{ width: `${LABEL_W}px` }">{{ t('Satellite') }}</div>
            <div class="relative h-8" :style="{ width: `${SLOTS_PER_DAY * PX}px` }">
              <div v-for="h in 24" :key="h" class="absolute inset-y-0 overflow-hidden border-l border-default px-1 py-1.5 text-xs text-muted" :style="{ left: `${(h - 1) * 2 * PX}px`, width: `${2 * PX}px` }">{{ PX >= 14 ? `${String(h - 1).padStart(2, '0')}:00` : String(h - 1).padStart(2, '0') }}</div>
            </div>
          </div>
          <div v-for="lane in lanes" :key="lane.satellite.id" class="flex border-b border-default last:border-b-0">
            <div class="sticky left-0 z-30 shrink-0 border-r border-default bg-default px-2 py-2 text-sm font-medium" :style="{ width: `${LABEL_W}px` }">{{ lane.satellite.name }}</div>
            <div
              class="relative shrink-0" :class="treeDrag && 'outline-dashed -outline-offset-2 outline-primary/40'" :data-lane="lane.satellite.id"
              @dragover.prevent
              @drop.prevent="onDropTask($event, lane.satellite.id)"
              :style="{ width: `${SLOTS_PER_DAY * PX}px`, height: `${lane.height}px`, backgroundImage: `repeating-linear-gradient(to right, var(--ui-border) 0 1px, transparent 1px ${2 * PX}px)` }">
              <div
                v-for="bar in lane.bars" :key="`${bar.task.id}:${bar.start}`"
                role="button" tabindex="0"
                :data-task="bar.task.id"
                :data-card="`${bar.task.id}:${date}`"
                :data-earlier="overdue(bar.task)"
                class="absolute z-[25] touch-none select-none overflow-hidden border px-1.5 py-1 text-xs leading-tight"
                :class="[overdue(bar.task) ? 'border-warning bg-warning/25' : 'border-primary bg-primary/15', selectedTaskId === bar.task.id && 'outline-2 outline-offset-1 outline-primary', editable(bar.task) ? 'cursor-grab border-dashed' : hasFeedbackDialog(bar.task) ? 'cursor-pointer' : 'cursor-default', isDragging(bar) && 'z-10 cursor-grabbing ']"
                :style="{ left: `${barLeft(bar)}px`, width: `${Math.max((bar.end - bar.start) * PX, 8)}px`, top: `${barTop(bar)}px`, height: `${LANE_H - 6}px` }"
                :title="`${bar.task.name} · ${bar.task.equipment} · ${label(bar)}`"
                @pointerdown="onPointerDown($event, bar)"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp(bar)"
                @pointercancel="cancelDrag"
                @click="activate(bar.task)"
                @keydown.enter.self="activate(bar.task)"
              >
                <div class="flex items-center gap-1">
                  <span class="truncate font-medium">{{ bar.task.name }}</span>
                  <span class="ml-auto"><MonitorLineControls v-if="isHead(bar.task)" :task-id="bar.task.id" /><MonitorAutoStart v-else :task-id="bar.task.id" :date="date" /></span>
                </div>
                <div class="truncate text-[10px] text-muted">{{ label(bar) }} · {{ bar.task.equipment }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <ArrowLayer :edges="edges" :highlight="selectedTaskId" />
    </div>
  </div>
</template>
