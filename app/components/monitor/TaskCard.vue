<script setup lang="ts">
import type { MonitorCell } from '~/utils/planning/monitor'
import { PlanningError } from '~/utils/planning/tasks'
import { keepInside } from '~/utils/layout'
import { hasFeedbackDialog } from '~/utils/planning/feedback'
import { isMonitorMovable } from '~/utils/planning/monitorEdit'
import { dateOf, dayIndex, dayOfSlot, SLOTS_PER_DAY } from '~/utils/planning/time'

const props = defineProps<{ cell: MonitorCell, fill?: boolean }>()
const { t } = useLocale()
const { selectedTaskId, selectedDay, today, controls, setMonitorPos } = usePlanning()
const { editMode, move, fail } = useMonitorEdit()
const feedbackTaskId = useState<string | null>('monitor:feedback-task', () => null)

const key = computed(() => `${props.cell.task.id}:${props.cell.date}`)
// Every task working today has its own buttons, on today's card only (a multi-day task has a card on each day).
const isHead = computed(() => props.cell.date === today.value && !!controls.value.get(props.cell.task.id)?.actions.length)
const editable = computed(() => editMode.value && isMonitorMovable(props.cell.task))

// Edit mode: drag a card anywhere in its own satellite row. Its horizontal position decides the date (the whole task
// moves by that many days); where you release it vertically is remembered. Dropping on the same date only repositions it.
interface Drag { startX: number, startY: number, dx: number, dy: number, box: DOMRect, lane: DOMRect | null, active: boolean }
const drag = ref<Drag | null>(null)
let suppressClick = false

function onPointerDown(event: PointerEvent) {
  if (!editable.value || event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const lane = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-lane-canvas]')?.getBoundingClientRect() ?? null
  drag.value = { startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, box, lane, active: false }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function onPointerMove(event: PointerEvent) {
  const d = drag.value
  if (!d) return
  // The card can be carried anywhere inside its own satellite row, and no further.
  const wanted = { dx: event.clientX - d.startX, dy: event.clientY - d.startY }
  const kept = d.lane ? keepInside(d.box.left + wanted.dx, d.box.top + wanted.dy, d.box.width, d.box.height, d.lane) : { x: d.box.left + wanted.dx, y: d.box.top + wanted.dy }
  d.dx = kept.x - d.box.left
  d.dy = kept.y - d.box.top
  if (!d.active && Math.hypot(wanted.dx, wanted.dy) > 4) d.active = true
}
function onPointerUp(event: PointerEvent) {
  const d = drag.value
  drag.value = null
  if (!d?.active) return
  suppressClick = true
  // Where the card now is decides the date: its centre, kept inside the row. A one-day card stays exactly
  // where it was dropped, across the lane as well as down it.
  // The card's centre decides the date. If the centre is outside the visible part of the chart (a wide card at its edge), the
  // visible part of the card is used instead.
  const py = d.box.top + d.dy + d.box.height / 2
  const chart = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('[data-arrow-clip]')?.getBoundingClientRect()
  const left = d.box.left + d.dx
  const centre = left + d.box.width / 2
  const visibleCentre = chart ? (Math.max(left, chart.left) + Math.min(left + d.box.width, chart.right)) / 2 : centre
  const columnAt = (x: number) => document.elementsFromPoint(x, py).map(e => e.closest<HTMLElement>('[data-date][data-lane]')).find(Boolean) ?? null
  const px = columnAt(centre) ? centre : visibleCentre
  const column = columnAt(px)
  const canvas = column?.closest<HTMLElement>('[data-lane-canvas]')
  const title = t('Cannot move {id}', { id: props.cell.task.id })
  if (!column?.dataset.date || !canvas) { fail(new PlanningError('Drop the card inside its own satellite row'), title); return }
  if (column.dataset.lane !== props.cell.task.satelliteId) { fail(new PlanningError('Tasks stay in their own satellite row'), title); return }
  const date = column.dataset.date
  const y = (d.box.top + d.dy - canvas.getBoundingClientRect().top)
  const days = dayIndex(date) - dayIndex(props.cell.date)
  const colBox = column.getBoundingClientRect()
  const dayFrac = dayIndex(date) + Math.min(0.999, Math.max(0.001, (px - colBox.left) / colBox.width))
  try {
    if (days !== 0 && !move(props.cell.task.id, days * SLOTS_PER_DAY)) return
    // The task's blocks on every day keep one height: moving one up or down moves them all, to the same place.
    const dates = [...new Set(props.cell.task.segments.map(s => dateOf(dayOfSlot(s.start) + days)))]
    const own = `${props.cell.task.id}:${date}`
    for (const d of dates) {
      const key = `${props.cell.task.id}:${d}`
      if (key !== own) setMonitorPos(key, y, undefined, false)
    }
    setMonitorPos(own, y, dayFrac)
  } catch (error) { fail(error, title) }
}
const cancelDrag = () => { drag.value = null }
onMounted(() => window.addEventListener('keydown', onEsc))
onBeforeUnmount(() => window.removeEventListener('keydown', onEsc))
function onEsc(event: KeyboardEvent) { if (event.key === 'Escape') cancelDrag() }

function activate() {
  if (suppressClick) { suppressClick = false; return }
  selectedTaskId.value = props.cell.task.id
  selectedDay.value = props.cell.date
  if (hasFeedbackDialog(props.cell.task)) feedbackTaskId.value = props.cell.task.id
}
</script>

<template>
  <div
    role="button"
    tabindex="0"
    :data-task="cell.task.id"
    :data-card="key"
    :data-earlier="cell.overdue"
    :style="drag?.active ? { transform: `translate(${drag.dx}px, ${drag.dy}px)`, zIndex: 35, position: 'relative' } : undefined"
    class="relative z-[25] touch-none select-none border text-left text-[11px] leading-tight transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary"
    :class="[ fill ? 'size-full overflow-hidden' : 'w-full', 'px-2 py-0', cell.overdue ? 'border-warning bg-warning/20' : 'border-default bg-default', selectedTaskId === cell.task.id && 'ring-2 ring-primary', editable ? 'cursor-grab border-dashed' : hasFeedbackDialog(cell.task) ? 'cursor-pointer' : 'cursor-default', drag?.active && 'cursor-grabbing opacity-80 ' ]"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="cancelDrag"
    @click="activate"
    @keydown.enter.self="activate"
  >
      <div class="flex h-full items-center gap-1">
        <div class="min-w-0 flex-1">
          <div class="truncate font-medium" :title="cell.task.name">{{ cell.task.name }}</div>
          <div class="truncate text-muted">{{ cell.task.equipment }}</div>
        </div>
        <MonitorLineControls v-if="isHead" :task-id="cell.task.id" />
        <MonitorAutoStart v-else :task-id="cell.task.id" :date="cell.date" />
      </div>
  </div>
</template>
