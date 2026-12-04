<script setup lang="ts">
import type { Satellite, TestTask } from '~/types/planning'
import { canMoveOnBoard, laneDate } from '~/utils/planning/arrange'
import { PlanningError } from '~/utils/planning/tasks'
import { BackendError } from '~/utils/backend/mapping'
import { boardEdges, type ArrowEdge } from '~/utils/arrows'
import { clockOf, dateOfMinute, linkInterval } from '~/utils/planning/timing'
import { DEMO_CALENDAR } from '~/utils/planning/calendar'
import { isWorkingDay } from '~/utils/planning/schedule'
import { addDays, addMonths, dateOf, datesBetween, dayIndex, dayOfSlot, monthRange, weekRange, weekdayOf } from '~/utils/planning/time'
import { COMPACT_BLOCK, ZOOM, centeredScrollLeft, columnGeometry, densityFor, dropPosition, keepInside, layoutLane, type LaneItem } from '~/utils/layout'

const props = defineProps<{ satellite: Satellite }>()

const { state, tasksOf, today, selectedTaskId, requestDate, moveToDate, checkBoardSave, saveBoard, saveRelations, saveLinkInterval, setBoardPos, times } = usePlanning()
const toast = useToast()
const { t, weekday: weekdayName, dateText } = useLocale()

type Mode = 'month' | 'weeks'
const mode = ref<Mode>('month')
const weekCount = ref(2)
const anchor = ref(today.value)
/** The task whose schedule dialog is open (the edit button on a block). */
const editing = ref<TestTask | null>(null)
const scroller = ref<HTMLElement | null>(null)
const canvas = ref<HTMLElement | null>(null)
const pendingArea = ref<HTMLElement | null>(null)
// A test item dragged from the Create task panel is dropped on a date: the Create task dialog opens for that date.
const itemDrag = useState<{ satelliteId: string, id: string, name: string } | null>('create:drag', () => null)
const createRequest = useState<{ satelliteId: string, id: string | null, name: string, date: string | null } | null>('create:request', () => null)
const accepts = computed(() => itemDrag.value?.satelliteId === props.satellite.id)
const overDate = ref<string | null>(null)
function dateAt(event: DragEvent): string | null {
  const box = canvas.value?.getBoundingClientRect()
  if (!box) return null
  const x = event.clientX - box.left
  const i = cols.value.lefts.findIndex((left, k) => x >= left && x < left + cols.value.widths[k]!)
  return i < 0 ? null : dates.value[i] ?? null
}
function onItemOver(event: DragEvent) {
  if (!accepts.value) return
  event.preventDefault()
  overDate.value = dateAt(event)
}
function onItemDrop(event: DragEvent) {
  const item = itemDrag.value
  const date = dateAt(event)
  overDate.value = null
  itemDrag.value = null
  if (item && item.satelliteId === props.satellite.id && date) createRequest.value = { satelliteId: item.satelliteId, id: item.id, name: item.name, date }
}

// Zoom: the width of one date column. Drag the date ruler, Ctrl/Cmd + scroll, or use the slider.
// Each satellite's chart has its own width zoom; the height is one value for every chart.
const chart = useChartZoom(`board:${props.satellite.id}`)
const colW = chart.zoom
const heightZoom = useHeightZoom()
// Blocks keep one fixed size and text whatever the zoom; the height only makes the lane taller or shorter.
const zoom = useZoomGestures(scroller, colW, { height: heightZoom })
useFitToWindow(scroller) // the chart scrolls inside itself with its date header fixed

const range = computed(() => mode.value === 'month' ? monthRange(anchor.value) : weekRange(anchor.value, weekCount.value))
const dates = computed(() => datesBetween(range.value.start, range.value.end))
const tasks = computed(() => tasksOf(props.satellite.id))

// Blocks with a date, ordered so that the automatic stacking under each date is stable.
const placedTasks = computed(() => tasks.value
  .map(task => ({ task, date: laneDate(task) }))
  .filter((x): x is { task: TestTask, date: string } => x.date != null && x.date >= range.value.start && x.date <= range.value.end)
  .sort((a, b) => a.date.localeCompare(b.date) || (a.task.startSlot ?? 0) - (b.task.startSlot ?? 0) || a.task.id.localeCompare(b.task.id, undefined, { numeric: true })))
const rangeStartDay = computed(() => dayIndex(range.value.start))
// Every date column is the shared width times its own scale (set by dragging the border between two columns).
const cols = computed(() => columnGeometry(rangeStartDay.value, dates.value.length, colW.value, i => chart.columnScale(dates.value[i]!)))
const resize = useColumnResize(chart.name, dates, cols, colW)
// A task that works on several days has its card on the first day and a plain block on each later day, joined by dotted lines.
interface Continuation { key: string, task: TestTask, date: string }
const continuations = computed<Continuation[]>(() => tasks.value
  .filter(task => task.arranged && task.status !== 'cancelled')
  .flatMap(task => task.segments.slice(1).map((seg) => { const date = dateOf(dayOfSlot(seg.start)); return { key: `${task.id}~${date}`, task, date } }))
  .filter(c => c.date >= range.value.start && c.date <= range.value.end))
const continuationByKey = computed(() => new Map(continuations.value.map(c => [c.key, c])))
const layout = computed(() => layoutLane(
  [
    ...placedTasks.value.map<LaneItem>(x => ({ id: x.task.id, day: dayIndex(x.date), pos: state.value.layout.board[x.task.id] })),
    ...continuations.value.map<LaneItem>(c => ({ id: c.key, day: dayIndex(c.date) }))
  ],
  cols.value, 96, heightZoom.value, COMPACT_BLOCK))
const taskById = computed(() => new Map(tasks.value.map(t => [t.id, t])))
const pendingArrangement = computed(() => tasks.value.filter(t => laneDate(t) == null && !t.arranged))
const pendingAllocation = computed(() => tasks.value.filter(t => laneDate(t) == null && t.arranged))
const outside = computed(() => tasks.value.filter((t) => {
  const date = laneDate(t)
  return date != null && (date < range.value.start || date > range.value.end)
}))
// Save is possible once a task has a date (the check on Save says what is still missing).
const canArrange = computed(() => tasks.value.some(t => laneDate(t) != null && t.status !== 'cancelled'))

const rangeLabel = computed(() => {
  const fmt = dateText
  return mode.value === 'month'
    ? fmt(range.value.start, { month: 'long', year: 'numeric' })
    : `${fmt(range.value.start, { month: 'short', day: 'numeric' })} – ${fmt(range.value.end, { month: 'short', day: 'numeric', year: 'numeric' })}`
})

const header = (date: string) => ({
  weekday: weekdayName(weekdayOf(dayIndex(date))),
  day: date.slice(8),
  month: date.slice(5, 7)
})
const working = (date: string) => isWorkingDay(dayIndex(date), state.value.strategy, DEMO_CALENDAR)

function step(direction: 1 | -1) {
  anchor.value = mode.value === 'month' ? addMonths(anchor.value, direction) : addDays(anchor.value, direction * weekCount.value * 7)
}

async function scrollTo(date: string) {
  await nextTick()
  const box = scroller.value
  const column = box?.querySelector<HTMLElement>(`[data-date="${date}"]`)
  if (box && column) box.scrollLeft = centeredScrollLeft({ left: box.getBoundingClientRect().left, scrollLeft: box.scrollLeft, clientWidth: box.clientWidth }, column.getBoundingClientRect())
}
const goToday = () => { anchor.value = today.value; void scrollTo(today.value) }
function locateSelected() {
  const task = tasks.value.find(t => t.id === selectedTaskId.value)
  const date = task && laneDate(task)
  if (!date) return toast.add({ title: t('Selected task has no date yet'), color: 'neutral' })
  anchor.value = date
  void scrollTo(date)
}

watch([mode, weekCount], () => scrollTo(anchor.value))
onMounted(() => scrollTo(today.value))

function fail(error: unknown) {
  if (error instanceof PlanningError || error instanceof BackendError) toast.add({ title: t('Cannot place task'), description: t(error.message), color: 'error' })
  else throw error
}

// ---- Dragging blocks freely -------------------------------------------------------------------------------------
// A block follows the pointer and lands exactly where it is released. Its centre decides the date; its position inside
// the lane (even a few pixels off a column's centre, or at any height) is remembered.
interface Grab { task: TestTask, startX: number, startY: number, offsetX: number, offsetY: number, w: number, h: number, x: number, y: number, active: boolean }
/** Where the carried block is drawn: the pointer's place, kept inside the chart (the lanes and the pending area below them). */
const carried = computed(() => {
  const g = grab.value
  const box = wrap.value?.getBoundingClientRect()
  if (!g) return { x: 0, y: 0 }
  const want = { x: g.x - g.offsetX, y: g.y - g.offsetY }
  return box ? keepInside(want.x, want.y, g.w, g.h, box) : want
})
const grab = ref<Grab | null>(null)
const dragging = useState<string | null>('board:dragging', () => null)

function onGrab(event: PointerEvent, task: TestTask) {
  const box = (event.target as HTMLElement).closest<HTMLElement>('[data-card]')?.getBoundingClientRect()
  if (!box) return
  grab.value = { task, startX: event.clientX, startY: event.clientY, offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, w: box.width, h: box.height, x: event.clientX, y: event.clientY, active: false }
  window.addEventListener('pointermove', onGrabMove)
  window.addEventListener('pointerup', onGrabEnd)
  window.addEventListener('keydown', onGrabKey)
}
function onGrabMove(event: PointerEvent) {
  const g = grab.value
  if (!g) return
  g.x = event.clientX
  g.y = event.clientY
  if (!g.active && Math.hypot(g.x - g.startX, g.y - g.startY) > 4) { g.active = true; dragging.value = g.task.id }
  if (g.active && scroller.value) { // near an edge the lane scrolls so a block can be carried to dates that are off screen
    const r = scroller.value.getBoundingClientRect()
    if (g.x < r.left + 40) scroller.value.scrollLeft -= 14
    else if (g.x > r.right - 40) scroller.value.scrollLeft += 14
  }
}
function stopGrab() {
  grab.value = null
  dragging.value = null
  window.removeEventListener('pointermove', onGrabMove)
  window.removeEventListener('pointerup', onGrabEnd)
  window.removeEventListener('keydown', onGrabKey)
}
function onGrabKey(event: KeyboardEvent) { if (event.key === 'Escape') stopGrab() }
const inside = (el: HTMLElement | null, x: number, y: number) => {
  const r = el?.getBoundingClientRect()
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

async function onGrabEnd() {
  const g = grab.value
  const at = carried.value // the block's own place, not the pointer's: it never leaves the chart
  stopGrab()
  if (!g?.active) return
  const task = g.task
  const drop = { x: at.x + g.offsetX, y: at.y + g.offsetY }
  try {
    if (inside(scroller.value, drop.x, drop.y) && canvas.value) {
      const canvasBox = canvas.value.getBoundingClientRect()
      const landing = dropPosition(drop, canvasBox, { x: g.offsetX, y: g.offsetY }, g.w, cols.value, { maxY: canvasBox.height - g.h })
      const date = dateOf(landing.day)
      // Same date: only the position changes. Another date: schedule it there (an arranged task is re-allocated from that date).
      if (date !== laneDate(task)) { if (task.arranged) await moveToDate(task.id, date); else await requestDate(task.id, date) }
      selectedTaskId.value = task.id
      const actual = laneDate(taskById.value.get(task.id) ?? task)
      if (actual === date) setBoardPos(task.id, { dayFrac: landing.dayFrac, y: landing.y })
      else {
        setBoardPos(task.id, null)
        toast.add({ title: t('{id} was placed on {where}', { id: task.id, where: actual ?? t('the pending area') }), description: t('Its devices and prerequisites did not allow {date}.', { date }), color: 'warning' })
      }
    } else if (inside(pendingArea.value, drop.x, drop.y)) {
      if (task.arranged) throw new PlanningError('Arranged tasks cannot go back to the pending area')
      await requestDate(task.id, null)
      setBoardPos(task.id, null)
    }
  } catch (e) { fail(e) }
}
onBeforeUnmount(stopGrab)

// The day (the workbench for it) opens by clicking an empty spot of its column. A press that moved is a drag, not a click.
let pressedAt: { x: number, y: number } | null = null
const pressBlank = (event: PointerEvent) => { pressedAt = { x: event.clientX, y: event.clientY } }
function openDay(event: MouseEvent, date: string) {
  const from = pressedAt
  pressedAt = null
  if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 5) return
  void navigateTo({ path: '/workbench', query: { date, satellite: props.satellite.id } })
}

// ---- Dependency arrows ----------------------------------------------------------------------------------------------
const { showDayLinks } = useDisplayOptions()
const dayLinks = computed<ArrowEdge[]>(() => tasks.value.flatMap((task) => {
  if (!task.arranged || task.segments.length < 2) return []
  const keys = [task.id, ...task.segments.slice(1).map(seg => `${task.id}~${dateOf(dayOfSlot(seg.start))}`)]
  return keys.slice(1).map((to, i) => ({ key: `${keys[i]}=>${to}`, from: keys[i]!, to, dashed: true, task: task.id }))
}))
// Each line shows its interval: the strategy's, or the one set on that line (click the line to change it).
const interval = computed(() => state.value.strategy.taskIntervalMinutes)
const edges = computed(() => [
  ...boardEdges(state.value.tasks, props.satellite.id).map((edge) => {
    const task = taskById.value.get(edge.task)
    return { ...edge, label: t('{n} min', { n: task ? linkInterval(task, edge.predecessor!, interval.value) : interval.value }) }
  }),
  ...(showDayLinks.value ? dayLinks.value : [])
])
/** The expected start of a follow-on task, shown under its block (its prerequisites' durations are estimates). */
function expected(task: TestTask): string | null {
  const time = times.value.get(task.id)
  if (!time || time.role !== 'follower' || time.start == null) return null
  const date = dateOfMinute(time.start)
  return t('Expected {time}', { time: date === laneDate(task) ? clockOf(time.start) : `${date.slice(5)} ${clockOf(time.start)}` })
}
const wrap = ref<HTMLElement | null>(null)
const linking = useState<string | null>('board:linking', () => null)
const draft = ref<{ from: string, x: number, y: number } | null>(null)
const removing = ref<ArrowEdge | null>(null)
/** The interval typed in the line dialog ('' = the strategy's). */
const lineInterval = ref('')
const lineError = ref<string | null>(null)
watch(removing, (edge) => {
  lineError.value = null
  const task = edge && taskById.value.get(edge.task)
  lineInterval.value = task?.intervalMinutes != null ? String(task.intervalMinutes) : ''
})
const nameOf = (id: string | undefined) => (id && taskById.value.get(id)?.name) || id || ''
const lineBusy = ref(false)
async function saveLine() {
  const edge = removing.value
  if (!edge?.predecessor) return
  lineBusy.value = true
  try {
    await saveLinkInterval(edge.task, edge.predecessor, lineInterval.value === '' ? null : lineInterval.value)
    removing.value = null
  } catch (error) {
    if (error instanceof PlanningError || error instanceof BackendError) lineError.value = t(error.message)
    else throw error
  } finally {
    lineBusy.value = false
  }
}
/** Other lines into the same task share its interval (the backend keeps one per task). */
const sharedLines = computed(() => {
  const task = removing.value && taskById.value.get(removing.value.task)
  return task ? task.predecessors.length - 1 : 0
})

/**
 * Links are started from the PREREQUISITE: drag from a task's right-hand handle onto the task that comes after it, and the
 * task you dragged from becomes a prerequisite of the one you dropped on. A task cannot reach back to its own prerequisite.
 */
function startLink(event: PointerEvent, task: TestTask) {
  selectedTaskId.value = task.id
  linking.value = task.id
  draft.value = { from: task.id, x: event.clientX, y: event.clientY }
  window.addEventListener('pointermove', onLinkMove)
  window.addEventListener('pointerup', onLinkEnd)
  window.addEventListener('keydown', onLinkKey)
}
function onLinkMove(event: PointerEvent) { if (draft.value) { draft.value = { ...draft.value, x: event.clientX, y: event.clientY } } }
function stopLink() {
  linking.value = null
  draft.value = null
  window.removeEventListener('pointermove', onLinkMove)
  window.removeEventListener('pointerup', onLinkEnd)
  window.removeEventListener('keydown', onLinkKey)
}
function onLinkKey(event: KeyboardEvent) { if (event.key === 'Escape') stopLink() }
async function onLinkEnd(event: PointerEvent) {
  const predecessor = linking.value // where the arrow starts
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-card]')
  stopLink()
  const successor = target?.dataset.card // where it ends
  if (!predecessor || !successor || !wrap.value?.contains(target!) || successor === predecessor) return
  const task = tasks.value.find(t => t.id === successor)
  if (!task) return
  if (task.predecessors.includes(predecessor)) { toast.add({ title: t('{pre} is already a prerequisite of {task}', { pre: predecessor, task: successor }), color: 'neutral' }); return }
  try {
    await saveRelations(successor, [...task.predecessors, predecessor])
    toast.add({ title: t('{pre} is now a prerequisite of {task}', { pre: predecessor, task: successor }), color: 'success' })
  } catch (error) { fail(error) }
}
onBeforeUnmount(stopLink)

/** Removes only the chosen link; other links and the time allocation stay as they are. */
async function removeLink() {
  const edge = removing.value
  removing.value = null
  if (!edge?.predecessor) return
  const task = tasks.value.find(t => t.id === edge.task)
  if (!task) return
  try {
    await saveRelations(task.id, task.predecessors.filter(p => p !== edge.predecessor))
    toast.add({ title: t('Removed {pre} as a prerequisite of {task}', { pre: edge.predecessor, task: task.id }), color: 'success' })
  } catch (error) { fail(error) }
}

/**
 * Save (month view): every task with a date is booked at its time (a first task at its start time, a follow-on task at its expected
 * start) and appears in Task Monitoring; no trip to the day view. Tasks without a device are named first, with the question
 * whether to give them random free devices (No: choose them with each task's edit button).
 */
const askDevices = ref<TestTask[] | null>(null)
function completeArrangement() {
  try {
    const without = checkBoardSave(props.satellite.id)
    if (without.length) askDevices.value = without
    else doSave()
  } catch (e) { fail(e) }
}
function doSave() {
  askDevices.value = null
  try {
    const result = saveBoard(props.satellite.id)
    toast.add({
      title: t('Arrangement saved'),
      description: result.failed.length
        ? t('{n} saved, {failed} not: {names}', { n: result.booked.length, failed: result.failed.length, names: result.failed.map(f => taskById.value.get(f.id)?.name ?? f.id).join(', ') })
        : t('Task Monitoring shows the tasks on their dates.'),
      color: result.failed.length ? 'warning' : 'success'
    })
  } catch (e) { fail(e) }
}
</script>

<template>
  <div class="space-y-3">
    <!-- Toolbar -->
    <div class="flex flex-wrap items-center gap-2">
      <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" size="sm" :aria-label="t('Previous')" @click="step(-1)" />
      <span class="min-w-36 text-center text-sm font-medium">{{ rangeLabel }}</span>
      <UButton icon="i-lucide-chevron-right" color="neutral" variant="outline" size="sm" :aria-label="t('Next')" @click="step(1)" />
      <UButton color="neutral" variant="outline" size="sm" :label="t('Today')" @click="goToday" />
      <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-locate-fixed" :label="t('Locate task')" :disabled="!selectedTaskId" @click="locateSelected" />
      <ZoomControl v-model="colW" v-model:height="heightZoom" :min="ZOOM.min" :max="ZOOM.max" :initial="ZOOM.initial" @step="zoom.zoomBy($event)" />
      <UFieldGroup class="ml-auto">
        <UButton size="sm" color="neutral" :variant="mode === 'month' ? 'solid' : 'outline'" :label="t('Month')" @click="mode = 'month'" />
        <UButton v-for="n in [1, 2, 3]" :key="n" size="sm" color="neutral" :variant="mode === 'weeks' && weekCount === n ? 'solid' : 'outline'" :label="t('{n}w', { n })" @click="mode = 'weeks'; weekCount = n" />
      </UFieldGroup>
      <UButton icon="i-lucide-check-check" size="sm" :label="t('Save arrangement')" :disabled="!canArrange" data-testid="board-save" @click="completeArrangement" />
    </div>

    <p v-if="outside.length" class="text-xs text-muted">
      {{ t(outside.length === 1 ? '{n} task outside this range:' : '{n} tasks outside this range:', { n: outside.length }) }}
      <button v-for="t in outside" :key="t.id" type="button" class="mr-1 underline" @click="selectedTaskId = t.id; locateSelected()">{{ t.name }}</button>
    </p>

    <!-- Lanes and the pending area share one relative wrapper so arrows can run between them. -->
    <div ref="wrap" class="relative space-y-3" :class="(linking || grab?.active) && 'select-none'">
    <!-- Date lanes: a free canvas. Drag the date ruler to zoom; drag a block anywhere. -->
    <div class="relative">
    <HeightHandle />
    <div ref="scroller" class="scroll-visible overflow-auto border border-default" data-testid="date-lanes" data-arrow-clip>
      <div class="relative" :style="{ width: `${cols.total}px` }">
        <div class="group/head sticky top-0 z-30 flex border-b border-default bg-default" :class="zoom.cursor.value" data-testid="zoom-ruler" :title="t('Drag left or right to zoom this chart. Drag up or down to change the height of every chart.')" @pointerdown="zoom.onRulerDown">
          <div v-for="(date, i) in dates" :key="date" class="relative shrink-0" :style="{ width: `${cols.widths[i]}px` }">
            <div
              class="flex size-full items-baseline gap-1 overflow-hidden border-r border-default px-1.5 py-1.5 text-left text-xs"
              :class="date === today ? 'bg-primary/10 font-semibold text-primary' : 'text-muted'"
            >
              <span v-if="densityFor(cols.widths[i]!) !== 'mini'">{{ header(date).weekday }}</span>
              <span class="text-sm" :class="date === today ? '' : 'text-default'">{{ header(date).day }}</span>
              <span v-if="densityFor(cols.widths[i]!) === 'full'" class="ml-auto">{{ header(date).month }}/</span>
            </div>
            <ColumnHandle :index="i" :active="resize.resizing.value === i" :label="t('Resize {date}', { date: date })" @begin="resize.begin" @reset="resize.reset" />
          </div>
        </div>
        <div ref="canvas" class="relative" :style="{ height: `${layout.height}px` }" data-testid="lane-canvas"
          @dragover="onItemOver" @dragleave="overDate = null" @drop.prevent="onItemDrop"
        >
          <div
            v-for="(date, i) in dates"
            :key="date"
            :data-date="date"
            class="absolute inset-y-0 cursor-pointer border-r border-default hover:bg-elevated/40"
            :class="[!working(date) && 'bg-elevated/60', date === today && 'bg-primary/5', accepts && overDate === date && 'bg-primary/20 outline-2 -outline-offset-2 outline-primary']"
            :style="{ left: `${cols.lefts[i]}px`, width: `${cols.widths[i]}px` }"
            :title="t('Click an empty spot to open this day')"
            @pointerdown="pressBlank"
            @click="openDay($event, date)"
          />
          <div
            v-for="p in layout.placed"
            :key="p.id"
            class="absolute z-[25]"
            :data-free="p.free"
            :style="{ left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` }"
          >
            <SatellitesTaskNode
              v-if="taskById.get(p.id)"
              :task="taskById.get(p.id)!"
              :dashed="!taskById.get(p.id)!.arranged"
              fill
              @edit="editing = $event" @linkstart="startLink" @grab="onGrab"
            />
            <SatellitesTaskNode v-else-if="continuationByKey.get(p.id)" :task="continuationByKey.get(p.id)!.task" :card-key="p.id" continuation fill />
            <span
              v-if="taskById.get(p.id) && expected(taskById.get(p.id)!)"
              class="pointer-events-none absolute left-0 top-full mt-0.5 whitespace-nowrap text-[10px] text-muted" data-testid="task-expected"
            >{{ expected(taskById.get(p.id)!) }}</span>
          </div>
        </div>
      </div>
    </div>
    </div>

    <!-- Bottom area: tasks without a date, or without time and device -->
    <div
      v-if="pendingArrangement.length || pendingAllocation.length"
      ref="pendingArea"
      class="border border-dashed p-3 transition"
      :class="grab?.active && !grab.task.arranged ? 'border-primary' : 'border-default'"
      data-testid="pending-area"
    >
      <p class="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{{ t('New · pending arrangement') }}</p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
        <SatellitesTaskNode v-for="task in pendingArrangement" :key="task.id" :task="task" dashed @edit="editing = $event" @linkstart="startLink" @grab="onGrab" />
      </div>
      <template v-if="pendingAllocation.length">
        <p class="mb-2 mt-4 text-xs font-medium uppercase tracking-wide text-muted">{{ t('Pending allocation · drop on a date to retry') }}</p>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
          <SatellitesTaskNode v-for="task in pendingAllocation" :key="task.id" :task="task" @edit="editing = $event" @linkstart="startLink" @grab="onGrab" />
        </div>
      </template>
    </div>

    <ArrowLayer :edges="edges" :highlight="selectedTaskId" :draft="draft" interactive @select="removing = $event" />
    </div>

    <UModal :open="removing != null" :title="t('Line {pre} → {task}', { pre: nameOf(removing?.predecessor), task: nameOf(removing?.task) })" :description="t('The task after the line is expected to start this long after the task before it ends.')" @update:open="(v: boolean) => { if (!v) removing = null }">
      <template #body>
        <form class="space-y-3" data-testid="line-dialog" @submit.prevent="saveLine">
          <UFormField :label="t('Interval (minutes)')" :help="t('Leave empty to use the strategy interval ({n} min).', { n: interval })">
            <UInput v-model="lineInterval" type="number" min="0" max="1440" step="1" :placeholder="String(interval)" class="w-32" data-testid="line-interval" />
          </UFormField>
          <p v-if="sharedLines > 0" class="text-xs text-muted">{{ t('This interval also applies to the other lines into {task}.', { task: nameOf(removing?.task) }) }}</p>
          <UAlert v-if="lineError" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="lineError" />
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-between gap-2">
          <UButton color="error" variant="ghost" icon="i-lucide-trash-2" :label="t('Remove line')" data-testid="line-remove" @click="removeLink" />
          <div class="flex gap-2">
            <UButton color="neutral" variant="ghost" :label="t('Cancel')" @click="removing = null" />
            <UButton :label="t('Save')" :loading="lineBusy" data-testid="line-save" @click="saveLine" />
          </div>
        </div>
      </template>
    </UModal>

    <UModal :open="askDevices != null" :title="t('Use random devices?')" :description="t('These tasks have no device yet. Give each a random free device? You can change it later with the task\'s edit button.')" @update:open="(v: boolean) => { if (!v) askDevices = null }">
      <template #body>
        <ul class="list-disc space-y-0.5 pl-5 text-sm" data-testid="random-device-list">
          <li v-for="task in askDevices ?? []" :key="task.id">{{ task.name }}</li>
        </ul>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('No, I\'ll choose')" @click="askDevices = null" />
          <UButton :label="t('Yes, random devices')" data-testid="random-device-yes" @click="doSave" />
        </div>
      </template>
    </UModal>

    <!-- The block being carried follows the pointer anywhere on the page. -->
    <Teleport to="body">
      <div
        v-if="grab?.active"
        class="pointer-events-none fixed z-50 opacity-90"
        :style="{ left: `${carried.x}px`, top: `${carried.y}px`, width: `${grab.w}px`, height: `${grab.h}px` }"
        data-testid="drag-ghost"
      >
        <SatellitesTaskNode :task="grab.task" :dashed="!grab.task.arranged" fill />
      </div>
    </Teleport>

    <WorkbenchScheduleModal :task="editing ? taskById.get(editing.id) ?? null : null" @close="editing = null" />
  </div>
</template>
