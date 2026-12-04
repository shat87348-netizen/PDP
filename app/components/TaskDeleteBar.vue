<script setup lang="ts">
import { PlanningError, segmentsOn } from '~/utils/planning/tasks'
import { BackendError } from '~/utils/backend/mapping'
import { dateOf, dayOfSlot } from '~/utils/planning/time'

/**
 * Deletes the selected task, whatever its status (the backend decides). For a task that works on several days, the block that
 * was clicked can be deleted on its own: only that day goes, the other days and the links between them stay.
 */
const { selectedTask, selectedDay, deleteTask, deleteTaskDay } = usePlanning()
const { t } = useLocale()
const toast = useToast()
const ask = ref<'task' | 'day' | null>(null)
const busy = ref(false)

const dayCount = computed(() => new Set(selectedTask.value?.segments.map(seg => dateOf(dayOfSlot(seg.start)))).size)
const canDeleteDay = computed(() => !!selectedTask.value && !!selectedDay.value && dayCount.value > 1 && segmentsOn(selectedTask.value, selectedDay.value) > 0)
const open = computed({ get: () => ask.value != null, set: (v) => { if (!v) ask.value = null } })

async function confirm() {
  const task = selectedTask.value
  const day = selectedDay.value
  if (!task || !ask.value) return
  busy.value = true
  try {
    if (ask.value === 'day' && day) await deleteTaskDay(task.id, day)
    else await deleteTask(task.id)
    toast.add({ title: t('{id} deleted', { id: task.id }), color: 'success' })
    ask.value = null
  } catch (error) {
    if (error instanceof PlanningError || error instanceof BackendError) toast.add({ title: t('Cannot delete {id}', { id: task.id }), description: t(error.message), color: 'error' })
    else throw error
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="selectedTask" class="flex flex-wrap items-center gap-2 border-t border-default pt-3" data-testid="delete-bar">
    <span class="min-w-0 flex-1 truncate text-muted" :title="selectedTask.name">{{ selectedTask.name }}</span>
    <UButton v-if="canDeleteDay" color="error" variant="soft" size="sm" icon="i-lucide-eraser" :label="t('Delete this day')" data-testid="delete-day" @click="ask = 'day'" />
    <UButton color="error" variant="soft" size="sm" icon="i-lucide-trash-2" :label="t('Delete task')" data-testid="delete-task" @click="ask = 'task'" />
    <UModal
      v-model:open="open"
      :title="ask === 'day' ? t('Delete this day?') : t('Delete this task?')"
      :description="ask === 'day' ? t('{name} loses its time on {date}. Its other days stay.', { name: selectedTask.name, date: selectedDay ?? '' }) : t('{id} · {name} will be removed. This cannot be undone.', { id: selectedTask.id, name: selectedTask.name })"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Keep it')" @click="ask = null" />
          <UButton color="error" :label="ask === 'day' ? t('Delete this day') : t('Delete task')" :loading="busy" @click="confirm" />
        </div>
      </template>
    </UModal>
  </div>
</template>
