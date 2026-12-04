<script setup lang="ts">
import { addDays, addMonths } from '~/utils/planning/time'

definePageMeta({ title: 'Task Monitoring', rightPanel: 'log' })

const { t, dateText, dateTime } = useLocale()
const { state, today, syncBoard } = usePlanning()
// Tasks planned on the board (a date and a time) but not booked or published yet join the plan; blocks already booked stay put.
// Run whenever the task list changes, not only on opening: after a reload the saved plan and the backend's tasks arrive after the
// page is mounted. When there is nothing to book, nothing changes, so this does not loop.
onMounted(() => watch(() => state.value.tasks, () => syncBoard(null, true), { immediate: true, flush: 'post' }))
const { editMode, moveToTodayBatch } = useMonitorEdit()
const plan = computed(() => state.value.monitorPlan)

type View = 'month' | 'day'
const view = useState<View>('monitor:view', () => 'month')
const date = useState<string>('monitor:date', () => today.value)
const locate = useState<string | null>('monitor:locate', () => null)

// The task tree can ask the calendar to jump to a date.
watch(locate, (d) => { if (d) { date.value = d; locate.value = null } })

const label = computed(() => view.value === 'month'
  ? dateText(date.value, { month: 'long', year: 'numeric' })
  : dateText(date.value, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))

const step = (n: 1 | -1) => { date.value = view.value === 'month' ? addMonths(date.value, n) : addDays(date.value, n) }
function openDay(d: string) { date.value = d; view.value = 'day' }

// ---- Edit mode: draw a box over earlier, un-run tasks, then confirm "Move to Today" beside the pointer. ----
interface Band { x0: number, y0: number, x1: number, y1: number, bounds: { left: number, top: number, right: number, bottom: number } }
const surface = ref<HTMLElement | null>(null)
const band = ref<Band | null>(null)
const prompt = ref<{ x: number, y: number, ids: string[] } | null>(null)
const rect = computed(() => band.value && { left: Math.min(band.value.x0, band.value.x1), top: Math.min(band.value.y0, band.value.y1), width: Math.abs(band.value.x1 - band.value.x0), height: Math.abs(band.value.y1 - band.value.y0) })

function onBandDown(event: PointerEvent) {
  if (!editMode.value || event.button !== 0 || prompt.value) return
  const target = event.target as HTMLElement
  if (target.closest('[data-task],button,a,input,[role=dialog]')) return
  // The box can only be drawn inside the chart's rows: not on the toolbar, the ruler or the scroll bars, and it never leaves the chart.
  const chart = target.closest<HTMLElement>('[data-arrow-clip]')
  if (!chart || target.closest('[data-testid=month-header],[data-testid=day-ruler]')) return
  if (target === chart && (event.offsetX > chart.clientWidth || event.offsetY > chart.clientHeight)) return
  const box = chart.getBoundingClientRect()
  const bounds = { left: box.left, top: box.top, right: box.left + chart.clientWidth, bottom: box.top + chart.clientHeight }
  band.value = { x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY, bounds }
  surface.value?.setPointerCapture(event.pointerId)
}
function onBandMove(event: PointerEvent) {
  const b = band.value
  if (b) { b.x1 = Math.min(b.bounds.right, Math.max(b.bounds.left, event.clientX)); b.y1 = Math.min(b.bounds.bottom, Math.max(b.bounds.top, event.clientY)) }
}
function onBandUp(event: PointerEvent) {
  const r = rect.value
  band.value = null
  if (!r || r.width < 6 || r.height < 6 || !surface.value) return
  const ids = new Set<string>()
  for (const el of surface.value.querySelectorAll<HTMLElement>('[data-earlier="true"]')) {
    const b = el.getBoundingClientRect()
    if (b.left < r.left + r.width && b.right > r.left && b.top < r.top + r.height && b.bottom > r.top && el.dataset.task) ids.add(el.dataset.task)
  }
  if (ids.size) prompt.value = { x: event.clientX, y: event.clientY, ids: [...ids] }
}
function confirmMove() {
  if (!prompt.value) return
  if (moveToTodayBatch(prompt.value.ids)) date.value = today.value
  prompt.value = null
}
const onEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') band.value = null }
onMounted(() => window.addEventListener('keydown', onEscape))
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape))
</script>

<template>
  <div class="space-y-3">
    <UEmpty
      v-if="!plan"
      icon="i-lucide-activity"
      :title="t('No saved arrangement yet')"
      :description="t('Monitoring shows the schedule published by Complete in the manual adjustment workbench.')"
    >
      <UButton to="/workbench" :label="t('Open the workbench')" />
    </UEmpty>

    <template v-else>
      <div class="flex flex-wrap items-center gap-2">
        <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" size="sm" :aria-label="view === 'month' ? t('Previous month') : t('Previous day')" @click="step(-1)" />
        <span class="min-w-40 text-center text-sm font-medium">{{ label }}</span>
        <UButton icon="i-lucide-chevron-right" color="neutral" variant="outline" size="sm" :aria-label="view === 'month' ? t('Next month') : t('Next day')" @click="step(1)" />
        <UButton color="neutral" variant="outline" size="sm" :label="view === 'month' ? t('This month') : t('Today')" @click="date = today" />
        <UFieldGroup>
          <UButton size="sm" color="neutral" :variant="view === 'month' ? 'solid' : 'outline'" :label="t('Month')" @click="view = 'month'" />
          <UButton size="sm" color="neutral" :variant="view === 'day' ? 'solid' : 'outline'" :label="t('Day')" @click="view = 'day'" />
        </UFieldGroup>
        <span class="ml-auto text-xs text-muted">{{ t('Saved {time} · v{version}', { time: dateTime(plan.savedAt), version: plan.version }) }}</span>
      </div>
      <div ref="surface" :class="band && 'select-none'" @pointerdown="onBandDown" @pointermove="onBandMove" @pointerup="onBandUp">
        <MonitorMonthView v-if="view === 'month'" :plan="plan" :date="date" @open-day="openDay" />
        <MonitorDayView v-else :plan="plan" :date="date" />
      </div>
      <div v-if="rect && (rect.width > 6 || rect.height > 6)" class="pointer-events-none fixed z-40 border border-primary bg-primary/10" :style="{ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` }" data-testid="selection-band" />
      <MonitorMoveToTodayPrompt v-if="prompt" :x="prompt.x" :y="prompt.y" :count="prompt.ids.length" @confirm="confirmMove" @cancel="prompt = null" />
    </template>

    <MonitorFeedbackDialog />
  </div>
</template>
