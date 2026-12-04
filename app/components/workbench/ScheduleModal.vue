<script setup lang="ts">
import type { TestTask } from '~/types/planning'
import { isScheduleEditable } from '~/utils/planning/workbench'
import { PlanningError } from '~/utils/planning/tasks'
import { BackendError } from '~/utils/backend/mapping'
import { laneDate } from '~/utils/planning/arrange'
import { dayIndex, isValidDate, slotToInput } from '~/utils/planning/time'
import { clockOf, dateOfMinute, linkInterval, MINUTES_PER_DAY } from '~/utils/planning/timing'

/**
 * A task's schedule: device, start, working duration and milestone. Opened from the day view and from the edit button of a block
 * on the board. How the start is set depends on the task:
 * - a follow-on task (it has lines from prerequisites) has no start of its own: it shows the previous task's end + the interval of
 *   that line, and its schedule starts there (rounded up to the 30-minute grid of the devices);
 * - a task without lines takes the start typed here, to the minute; this makes it the first task of its sequence.
 */
const props = defineProps<{ task: TestTask | null }>()
const emit = defineEmits<{ close: [] }>()

const { state, calendar, setRun, saveMilestone, saveTiming, saveDuration, times } = usePlanning()
const { t } = useLocale()
const toast = useToast()

const form = reactive({ equipment: '', start: '', hours: '' as string, milestone: '' })
const error = ref<string | null>(null)
const busy = ref(false)
const open = computed({
  get: () => props.task != null,
  set: (value) => { if (!value) emit('close') }
})
const editable = computed(() => !!props.task && isScheduleEditable(props.task))
const follower = computed(() => !!props.task?.predecessors.length)
const at = (minutes: number) => `${dateOfMinute(minutes)} ${clockOf(minutes)}`

/** A follow-on task's start: the latest (prerequisite end + line interval), and which prerequisite gives it. */
const computedStart = computed(() => {
  const task = props.task
  if (!task || !follower.value) return null
  const time = times.value.get(task.id)
  const interval = state.value.strategy.taskIntervalMinutes
  let from: { name: string, end: number, gap: number } | null = null
  for (const id of task.predecessors) {
    const end = times.value.get(id)?.end
    const pred = state.value.tasks.find(x => x.id === id)
    if (end == null || !pred) continue
    const gap = linkInterval(task, id, interval)
    if (!from || end + gap > from.end + from.gap) from = { name: pred.name, end, gap }
  }
  return { start: time?.start ?? null, from }
})

watch(() => props.task, (task) => {
  error.value = null
  if (!task) return
  form.equipment = task.equipment ?? calendar.equipment[0] ?? ''
  const date = laneDate(task)
  form.start = date && task.startTime ? `${date}T${task.startTime}` : task.startSlot != null ? slotToInput(task.startSlot) : date ? `${date}T${state.value.strategy.workStart}` : ''
  form.hours = String(task.baseSlots / 2)
  form.milestone = task.milestone ?? ''
}, { immediate: true })

/** "YYYY-MM-DDTHH:mm" (any minute) -> minutes since 1970 plant time. */
function minutesOf(value: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!m || !isValidDate(m[1])) throw new PlanningError('Enter a complete start date and time')
  return dayIndex(m[1]!) * MINUTES_PER_DAY + Number(m[2]) * 60 + Number(m[3])
}

async function save() {
  const task = props.task
  if (!task) return
  busy.value = true
  error.value = null
  try {
    const hours = Number(form.hours)
    if (!form.hours || !Number.isInteger(hours) || hours < 1) {
      throw new PlanningError('Planned hours must be a whole number greater than 0')
    }
    let startMinute: number
    if (follower.value) {
      const start = computedStart.value?.start
      if (start == null) throw new PlanningError('The start of this task is not known yet: the tasks before it need a time first')
      startMinute = start
    } else {
      startMinute = minutesOf(form.start)
    }
    // Devices are booked in 30-minute steps: a follow-on task waits for the next step, a first task's booking starts in its step.
    const startSlot = follower.value ? Math.ceil(startMinute / 30) : Math.floor(startMinute / 30)
    setRun(task.id, { equipment: form.equipment, startSlot, durationSlots: hours * 2 })
    saveMilestone(task.id, form.milestone || null)
    // The backend keeps the duration in whole hours (POST /task/save `duration`).
    if (hours !== task.plannedHours) await saveDuration(task.id, hours)
    if (!follower.value) {
      const startTime = clockOf(startMinute)
      if (startTime !== task.startTime || task.predecessors.length) await saveTiming(task.id, { role: 'lead', startTime, predecessors: [] })
    }
    toast.add({ title: t('{id} scheduled', { id: task.name }), color: 'success' })
    emit('close')
  } catch (e) {
    if (e instanceof PlanningError || e instanceof BackendError) error.value = t(e.message)
    else throw e
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="task ? t('Schedule · {id}', { id: task.name }) : t('Schedule')" :description="task?.name">
    <template #body>
      <form class="space-y-4" data-testid="schedule-dialog" @submit.prevent="save">
        <UAlert v-if="!editable" color="neutral" variant="subtle" icon="i-lucide-lock" :title="t('This task is read-only')" :description="t('Running and finished tasks cannot be rescheduled, and a task needs its prerequisites saved first.')" />
        <UFormField :label="t('Device')">
          <USelect v-model="form.equipment" :items="[...calendar.catalog]" :disabled="!editable" class="w-full" />
        </UFormField>
        <UFormField v-if="follower" :label="t('Start')" :help="t('A follow-on task starts after the task before it: its end plus the interval of the line. Click the line on the board to change the interval.')">
          <p class="border border-default bg-elevated/40 px-2.5 py-1.5 text-sm" data-testid="schedule-computed-start">
            <template v-if="computedStart?.start != null && computedStart.from">
              {{ t('Expected {time}', { time: at(computedStart.start) }) }}
              <span class="text-muted">= {{ t('{name} ends {end} + {n} min', { name: computedStart.from.name, end: at(computedStart.from.end), n: computedStart.from.gap }) }}</span>
            </template>
            <span v-else class="text-warning">{{ t('Not known yet: the tasks before it need a time first.') }}</span>
          </p>
        </UFormField>
        <UFormField v-else :label="t('Start')" :help="t('The first task of a sequence starts at this time. A start outside working hours counts as overtime.')">
          <UInput v-model="form.start" type="datetime-local" step="60" :disabled="!editable" class="w-full" data-testid="schedule-start" />
        </UFormField>
        <UFormField :label="follower ? t('Estimated duration (hours)') : t('Working duration (hours)')" :help="follower ? t('An estimate: the tasks before it may finish earlier or later.') : t('It runs straight through from its start, nights and weekends included.')">
          <UInput v-model="form.hours" type="number" min="1" step="1" :disabled="!editable" class="w-full" data-testid="schedule-hours" />
        </UFormField>
        <UFormField :label="t('Milestone (optional)')" :help="t('Finish-by date. Lateness is reported against the strategy\'s milestone threshold.')">
          <UInput v-model="form.milestone" type="date" :disabled="!editable" class="w-full" />
        </UFormField>
        <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="error" />
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Close')" @click="emit('close')" />
          <UButton type="submit" :label="t('Save schedule')" :disabled="!editable" :loading="busy" />
        </div>
      </form>
    </template>
  </UModal>
</template>
