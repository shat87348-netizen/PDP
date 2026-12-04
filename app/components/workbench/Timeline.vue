<script setup lang="ts">
import type { TestTask } from '~/types/planning'
import { isWorkingDay, maintenanceSegments, workWindow } from '~/utils/planning/schedule'
import { windowEdges } from '~/utils/arrows'
import { isScheduleEditable } from '~/utils/planning/workbench'
import { overtimeSlotCount } from '~/utils/planning/segments'
import { issuesOf } from '~/utils/planning/validate'
import { PlanningError } from '~/utils/planning/tasks'
import { TIME_ZOOM, ZOOM, clampTimeZoom, clampZoom, daySlotWidth } from '~/utils/layout'
import { SLOTS_PER_DAY, addDays, datesBetween, dayIndex, formatSlot, slotInDay, weekdayOf } from '~/utils/planning/time'

export type Scale = 'day' | 'hour' | 'half'
type Mode = 'move' | 'start' | 'end'

const props = defineProps<{ scale: Scale, date: string, satelliteId?: string | null }>()
const emit = defineEmits<{ open: [task: TestTask] }>()

const { state, calendar, issues, today, selectedTaskId, draggingTaskId, shift, resize, place } = usePlanning()
const toast = useToast()
const { t, weekday: weekdayName } = useLocale()

// Pixels per 30-minute slot. The day scale follows the shared date zoom (a whole day is 96 px at the default); the hour and
// 30-minute scales follow the shared time zoom (20 and 40 px per slot at the default), as in the monitor's day view.
const LANE_H = 36
const dateZoom = useDateZoom()
const timeZoom = useTimeZoom()
const ppx = computed(() => props.scale === 'day' ? daySlotWidth(dateZoom.value) : props.scale === 'hour' ? timeZoom.value : timeZoom.value * 2)

const days = computed(() => props.scale === 'day' ? datesBetween(addDays(props.date, -3), addDays(props.date, 10)) : [props.date])
const originSlot = computed(() => dayIndex(days.value[0]!) * SLOTS_PER_DAY)
const totalSlots = computed(() => days.value.length * SLOTS_PER_DAY)
const width = computed(() => totalSlots.value * ppx.value)
const px = (slot: number) => (slot - originSlot.value) * ppx.value

interface Item { key: string, task: TestTask, segIndex: number | null, start: number, end: number, lane: number }

const rows = computed(() => calendar.catalog.map((name) => {
  const items: Item[] = []
  for (const task of state.value.tasks) {
    if (props.satelliteId && task.satelliteId !== props.satelliteId) continue
    if (task.equipment !== name || !task.segments.length || task.status === 'cancelled') continue
    if (props.scale === 'day') {
      items.push({ key: task.id, task, segIndex: null, start: task.segments[0]!.start, end: task.segments[task.segments.length - 1]!.end, lane: 0 })
    } else {
      task.segments.forEach((seg, segIndex) => items.push({ key: `${task.id}:${segIndex}`, task, segIndex, start: seg.start, end: seg.end, lane: 0 }))
    }
  }
  const visible = items
    .filter(i => i.end > originSlot.value && i.start < originSlot.value + totalSlots.value)
    .sort((a, b) => a.start - b.start)
  const laneEnds: number[] = []
  for (const item of visible) {
    let lane = laneEnds.findIndex(end => end <= item.start)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = item.end
    item.lane = lane
  }
  const maintenance = maintenanceSegments(name, calendar)
    .filter(m => m.end > originSlot.value && m.start < originSlot.value + totalSlots.value)
  return { name, items: visible, lanes: Math.max(1, laneEnds.length), maintenance }
}))

/** Prerequisite links among the visible blocks, with open ends for prerequisites/dependents outside the window. */
const edges = computed(() => {
  const cards = new Map<string, string[]>()
  const start = new Map<string, number>()
  for (const row of rows.value) {
    for (const item of row.items) {
      cards.set(item.task.id, [...(cards.get(item.task.id) ?? []), item.key])
      start.set(item.key, item.start)
    }
  }
  for (const keys of cards.values()) keys.sort((a, b) => start.get(a)! - start.get(b)!)
  return windowEdges(props.satelliteId ? state.value.tasks.filter(t => t.satelliteId === props.satelliteId) : state.value.tasks, cards, originSlot.value, originSlot.value + totalSlots.value)
})

/** Non-working shading: weekends/holidays all day, otherwise the hours outside the working window. */
const shading = computed(() => {
  const win = workWindow(state.value.strategy)
  return days.value.flatMap((date) => {
    const day = dayIndex(date)
    const base = day * SLOTS_PER_DAY
    return isWorkingDay(day, state.value.strategy, calendar)
      ? [{ start: base, end: base + win.start }, { start: base + win.end, end: base + SLOTS_PER_DAY }]
      : [{ start: base, end: base + SLOTS_PER_DAY }]
  })
})

const hours = computed(() => Array.from({ length: 24 }, (_, h) => h))
const dayLabel = (date: string) => `${weekdayName(weekdayOf(dayIndex(date)))} ${date.slice(8)}`
const hhmm = (slot: number) => formatSlot(slot).slice(11)
const timeRange = (item: Item) => `${hhmm(item.start)}–${item.end % SLOTS_PER_DAY === 0 ? '24:00' : hhmm(item.end)}`

/** Hours of this piece, and what is still unscheduled of the task's planned work after it (the later days take it up). */
const halfHours = (slots: number) => String(slots / 2)
function allocation(item: Item): string {
  if (item.segIndex == null) return ''
  const used = item.task.segments.slice(0, item.segIndex + 1).reduce((sum, seg) => sum + seg.end - seg.start, 0)
  return t('{hours} h this day · {left} h left', { hours: halfHours(item.end - item.start), left: halfHours(Math.max(0, item.task.baseSlots - used)) })
}

const itemHasOvertime = (item: Item) => overtimeSlotCount(item.segIndex == null ? item.task.segments : [item.task.segments[item.segIndex]!], state.value.strategy, calendar) > 0
const itemBlocked = (item: Item) => issuesOf(issues.value, item.task.id).some(i => i.severity === 'block')
const itemTitle = (item: Item) => item.segIndex == null
  ? `${item.task.name} · ${formatSlot(item.start)} → ${formatSlot(item.end)}`
  : `${item.task.name} · ${formatSlot(item.start)} → ${hhmm(item.end)} · ${allocation(item)}`

// ---- Pointer drag (move / resize) --------------------------------------------------------------------------------
interface Drag { key: string, taskId: string, mode: Mode, segIndex: number | null, startX: number, startY: number, dx: number, active: boolean }
const drag = ref<Drag | null>(null)

const snapSlots = (dx: number, mode: Mode): number =>
  props.scale === 'day' && mode === 'move' ? Math.round(dx / (ppx.value * SLOTS_PER_DAY)) * SLOTS_PER_DAY : Math.round(dx / ppx.value)

function onPointerDown(event: PointerEvent, item: Item, mode: Mode) {
  if (event.button !== 0) return
  selectedTaskId.value = item.task.id
  if (!isScheduleEditable(item.task)) return
  drag.value = { key: item.key, taskId: item.task.id, mode, segIndex: item.segIndex, startX: event.clientX, startY: event.clientY, dx: 0, active: false }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  const d = drag.value
  if (!d) return
  d.dx = event.clientX - d.startX
  if (!d.active && Math.hypot(d.dx, event.clientY - d.startY) > 4) d.active = true
}

function onPointerUp(event: PointerEvent, item: Item) {
  const d = drag.value
  drag.value = null
  if (!d) return emit('open', item.task)
  if (!d.active) return emit('open', item.task)
  try {
    const delta = snapSlots(event.clientX - d.startX, d.mode)
    if (d.mode === 'move') {
      const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-device]')?.dataset.device
      shift(d.taskId, delta, under)
    } else if (d.segIndex != null) {
      resize(d.taskId, d.segIndex, d.mode, delta)
    }
  } catch (error) { fail(error) }
}

const cancelDrag = () => { drag.value = null }
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') cancelDrag() }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

function barStyle(item: Item) {
  let left = px(item.start)
  let w = (item.end - item.start) * ppx.value
  const d = drag.value
  if (d?.active && d.key === item.key) {
    const snapped = snapSlots(d.dx, d.mode) * ppx.value
    if (d.mode === 'move') left += snapped
    else if (d.mode === 'start') { left += snapped; w -= snapped } else w += snapped
  }
  return { left: `${left}px`, width: `${Math.max(w, 6)}px`, top: `${item.lane * LANE_H + 4}px`, height: `${LANE_H - 6}px` }
}

// ---- Drop from the pending list --------------------------------------------------------------------------------
function onDrop(event: DragEvent, device: string) {
  const id = draggingTaskId.value
  draggingTaskId.value = null
  if (!id) return
  try {
    const x = event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left
    const slot = originSlot.value + Math.max(0, Math.floor(x / ppx.value))
    // Day scale drops land at the start of working hours on that date.
    const start = props.scale === 'day' ? Math.floor(slot / SLOTS_PER_DAY) * SLOTS_PER_DAY + workWindow(state.value.strategy).start : slot
    place(id, device, start)
    selectedTaskId.value = id
  } catch (error) { fail(error) }
}

function fail(error: unknown) {
  if (error instanceof PlanningError) toast.add({ title: t('Cannot change the schedule'), description: t(error.message), color: 'error' })
  else throw error
}

// ---- Scroll position --------------------------------------------------------------------------------------------
const scroller = ref<HTMLElement | null>(null)
const LABEL_W = 112
const zoomLevel = computed<number>({
  get: () => props.scale === 'day' ? dateZoom.value : timeZoom.value,
  set: (value) => { if (props.scale === 'day') dateZoom.value = value; else timeZoom.value = value }
})
const zoomLimits = computed(() => props.scale === 'day' ? ZOOM : TIME_ZOOM)
const zoom = useZoomGestures(scroller, zoomLevel, { labelWidth: LABEL_W, clamp: n => props.scale === 'day' ? clampZoom(n) : clampTimeZoom(n) })
async function resetScroll() {
  await nextTick()
  if (!scroller.value) return
  scroller.value.scrollLeft = props.scale === 'day' ? Math.max(0, 3 * SLOTS_PER_DAY * ppx.value - 40) : Math.max(0, 8 * 2 * ppx.value - 40)
}
watch(() => [props.scale, props.date], resetScroll)
onMounted(resetScroll)
</script>

<template>
  <div class="space-y-2">
    <div class="flex justify-end">
      <ZoomControl v-model="zoomLevel" :min="zoomLimits.min" :max="zoomLimits.max" :initial="zoomLimits.initial" :step="scale === 'day' ? 4 : 1" @step="zoom.zoomBy($event)" />
    </div>
  <div class="relative">
  <div ref="scroller" class="scroll-visible overflow-auto border border-default" data-testid="timeline" data-arrow-clip :data-arrow-clip-inset-left="LABEL_W">
    <div class="min-w-max">
      <!-- Header -->
      <div class="sticky top-0 z-40 flex border-b border-default bg-default" :class="zoom.dragging.value ? 'cursor-ew-resize' : 'cursor-col-resize'" data-testid="timeline-ruler" :title="t('Drag left or right to zoom')" @pointerdown="zoom.onRulerDown">
        <div class="sticky left-0 z-40 w-28 shrink-0 border-r border-default bg-default px-2 py-1.5 text-xs text-muted">{{ t('Device') }}</div>
        <div class="relative h-8 shrink-0" :style="{ width: `${width}px` }">
          <template v-if="scale === 'day'">
            <div
              v-for="(d, i) in days" :key="d"
              class="absolute inset-y-0 border-r border-default px-1.5 py-1.5 text-xs"
              :class="[d === date ? 'bg-primary/10 font-semibold text-primary' : 'text-muted', d === today && 'underline decoration-dotted']"
              :style="{ left: `${i * SLOTS_PER_DAY * ppx}px`, width: `${SLOTS_PER_DAY * ppx}px` }"
            >{{ dayLabel(d) }}</div>
          </template>
          <template v-else>
            <div
              v-for="h in hours" :key="h"
              class="absolute inset-y-0 border-l border-default px-1 py-1.5 text-xs text-muted"
              :style="{ left: `${h * 2 * ppx}px`, width: `${2 * ppx}px` }"
            >{{ String(h).padStart(2, '0') }}:00</div>
            <div class="absolute right-0 inset-y-0 border-l border-default px-1 py-1.5 text-xs text-muted">24:00</div>
          </template>
        </div>
      </div>

      <!-- Device rows -->
      <div v-for="row in rows" :key="row.name" class="flex border-b border-default last:border-b-0">
        <div class="sticky left-0 z-30 flex w-28 shrink-0 items-start border-r border-default bg-default px-2 py-2 text-sm">
          <span class="truncate">{{ row.name }}</span>
        </div>
        <div
          class="relative shrink-0"
          :data-device="row.name"
          :style="{ width: `${width}px`, height: `${row.lanes * LANE_H + 4}px` }"
          @dragover.prevent
          @drop.prevent="onDrop($event, row.name)"
        >
          <!-- grid lines -->
          <div
            v-if="scale !== 'day'"
            class="absolute inset-0"
            :style="{ backgroundImage: `repeating-linear-gradient(to right, var(--ui-border) 0 1px, transparent 1px ${2 * ppx}px)` }"
          />
          <div v-else class="absolute inset-0" :style="{ backgroundImage: `repeating-linear-gradient(to right, var(--ui-border) 0 1px, transparent 1px ${SLOTS_PER_DAY * ppx}px)` }" />
          <div v-for="(s, i) in shading" :key="`n${i}`" class="absolute inset-y-0 bg-elevated/70" :style="{ left: `${px(s.start)}px`, width: `${(s.end - s.start) * ppx}px` }" />
          <div
            v-for="(m, i) in row.maintenance" :key="`m${i}`"
            class="absolute inset-y-0 bg-error/10"
            :style="{ left: `${px(Math.max(m.start, originSlot))}px`, width: `${(Math.min(m.end, originSlot + totalSlots) - Math.max(m.start, originSlot)) * ppx}px`, backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, var(--ui-error) 6px 7px)', backgroundBlendMode: 'multiply' }"
            :title="t('Maintenance')"
          />

          <div
            v-for="item in row.items" :key="item.key"
            role="button" tabindex="0"
            :data-task="item.task.id"
            :data-card="item.key"
            :title="itemTitle(item)"
            class="absolute z-[25] select-none overflow-hidden border text-xs leading-tight touch-none"
            :class="[ itemHasOvertime(item) ? 'border-warning bg-warning/25' : 'border-primary bg-primary/15', itemBlocked(item) && 'ring-2 ring-error', selectedTaskId === item.task.id && 'outline-2 outline-offset-1 outline-primary', isScheduleEditable(item.task) ? 'cursor-grab' : 'cursor-default opacity-80', drag?.active && drag.key === item.key && 'z-10 cursor-grabbing ' ]"
            :style="barStyle(item)"
            @pointerdown="onPointerDown($event, item, 'move')"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp($event, item)"
            @pointercancel="cancelDrag"
            @keydown.enter="emit('open', item.task)"
          >
            <div class="truncate px-1.5 pt-0.5 font-medium">{{ item.task.name }}</div>
            <div v-if="scale !== 'day'" class="truncate px-1.5 text-[10px] text-muted">{{ timeRange(item) }} · {{ allocation(item) }}</div>
            <template v-if="scale !== 'day' && isScheduleEditable(item.task) && item.segIndex != null">
              <span class="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-primary/40" data-handle="start" @pointerdown.stop="onPointerDown($event, item, 'start')" @pointermove.stop="onPointerMove" @pointerup.stop="onPointerUp($event, item)" />
              <span class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-primary/40" data-handle="end" @pointerdown.stop="onPointerDown($event, item, 'end')" @pointermove.stop="onPointerMove" @pointerup.stop="onPointerUp($event, item)" />
            </template>
          </div>
        </div>
      </div>
    </div>
    </div>
    <ArrowLayer :edges="edges" :highlight="selectedTaskId" />
  </div>
  </div>
</template>
