<script setup lang="ts">
import { BackendError } from '~/utils/backend/mapping'
import { MAX_TASK_NAME, PlanningError } from '~/utils/planning/tasks'
import type { TaskRole } from '~/utils/planning/timing'

/**
 * The Create task dialog: the name is the test item's name plus a random id and the duration starts at 2 hours; both can be changed.
 * The planner also says how the task starts. A follow-on task (the default) gets its prerequisites as lines drawn on the board after
 * it is created; it then starts the strategy's interval after them. The first task of a sequence needs its start time here.
 */
const request = useState<{ satelliteId: string, id: string | null, name: string, date: string | null } | null>('create:request', () => null)
const { state, addTask, requestDate } = usePlanning()
const { t } = useLocale()
const toast = useToast()

const DEFAULT_HOURS = 2
const form = reactive({ name: '', hours: String(DEFAULT_HOURS), role: 'follower' as TaskRole, startTime: '' })
const error = ref<string | null>(null)
const busy = ref(false)
const open = computed({ get: () => request.value != null, set: (value) => { if (!value) request.value = null } })
const satellite = computed(() => state.value.satellites.find(s => s.id === request.value?.satelliteId) ?? null)
const roles = computed(() => [
  { value: 'follower', label: t('Follows another task'), description: t('Starts {n} min after the task before it ends. Draw the line from that task on the board.', { n: state.value.strategy.taskIntervalMinutes }) },
  { value: 'lead', label: t('First task of a sequence'), description: t('Starts at a set time.') }
])

const randomId = (): string => Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0')
watch(request, (value) => {
  if (!value) return
  const base = (value.name || t('Test task')).slice(0, MAX_TASK_NAME - 7)
  form.name = `${base}_${randomId()}`
  form.hours = String(DEFAULT_HOURS)
  form.role = 'follower'
  form.startTime = state.value.strategy.workStart
  error.value = null
})

async function submit() {
  const value = request.value
  if (!value) return
  error.value = null
  busy.value = true
  try {
    const task = await addTask({
      satelliteId: value.satelliteId, name: form.name, plannedHours: form.hours, testItemId: value.id,
      role: form.role, startTime: form.role === 'lead' ? form.startTime : null, date: value.date
    })
    request.value = null
    toast.add({ title: t('Task {id} created', { id: task.name }), color: 'success' })
    // The task was created on the date it was dropped on; only an answer without that date needs it sent again. The board stays open.
    if (value.date && task.requestedDate !== value.date) await requestDate(task.id, value.date)
  } catch (e) {
    if (e instanceof PlanningError || e instanceof BackendError) error.value = t(e.message)
    else throw e
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="satellite ? t('Create task · {name}', { name: satellite.name }) : t('Create task')" :content="NO_DESCRIPTION">
    <template #body>
      <form class="space-y-4" data-testid="create-dialog" @submit.prevent="submit">
        <p v-if="request?.date" class="text-sm text-muted">{{ t('Date: {date}', { date: request.date }) }}</p>
        <UFormField :label="t('Task name')" required>
          <UInput v-model="form.name" :maxlength="MAX_TASK_NAME" class="w-full" data-testid="create-name" />
        </UFormField>
        <UFormField :label="form.role === 'follower' ? t('Estimated hours') : t('Planned hours')" :help="form.role === 'follower' ? t('An estimate: the tasks before it may finish earlier or later.') : undefined" required>
          <div class="flex items-center gap-2">
            <UInput v-model="form.hours" type="number" min="1" step="1" class="w-24" data-testid="create-hours" />
            <span class="text-sm text-muted">{{ t('hours') }}</span>
          </div>
        </UFormField>
        <UFormField :label="t('How it starts')" required>
          <URadioGroup v-model="form.role" :items="roles" data-testid="create-role" />
        </UFormField>
        <UFormField v-if="form.role === 'lead'" :label="t('Start time')" required>
          <UInput v-model="form.startTime" type="time" class="w-32" data-testid="create-start-time" />
        </UFormField>
        <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="error" />
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Cancel')" @click="open = false" />
          <UButton type="submit" :label="t('Confirm')" :loading="busy" />
        </div>
      </form>
    </template>
  </UModal>
</template>
