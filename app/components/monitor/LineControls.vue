<script setup lang="ts">
import type { LineAction } from '~/types/planning'
import { ACTION_LABELS } from '~/utils/planning/execution'
import { PlanningError } from '~/utils/planning/tasks'
import { BackendError } from '~/utils/backend/mapping'

/**
 * The buttons of one task in today's monitoring views (see taskControls). The backend starts tasks at their time, so these only act
 * on work that has begun: Stop and End a running task, Continue an interrupted one, Run again a failed or ended one.
 */
const props = defineProps<{ taskId: string }>()
const { controls, runTask, state } = usePlanning()
const { t } = useLocale()
const toast = useToast()

const control = computed(() => controls.value.get(props.taskId) ?? null)
const taskName = computed(() => state.value.tasks.find(x => x.id === props.taskId)?.name ?? props.taskId)
const confirmEnd = ref(false)
const confirmStart = ref(false)

const ICONS: Record<LineAction, { icon: string, color: 'success' | 'error' | 'neutral' }> = {
  start: { icon: 'i-lucide-play', color: 'success' },
  resume: { icon: 'i-lucide-play', color: 'success' },
  pause: { icon: 'i-lucide-square', color: 'error' },
  end: { icon: 'i-lucide-flag', color: 'neutral' },
  reload: { icon: 'i-lucide-rotate-ccw', color: 'neutral' }
}

const label = (action: LineAction) => ACTION_LABELS[action]
function press(action: LineAction) {
  if (action === 'start') confirmStart.value = true
  else if (action === 'end') confirmEnd.value = true
  else run(action)
}

const busy = ref(false)
async function run(action: LineAction) {
  if (busy.value) return
  busy.value = true
  try {
    await runTask(props.taskId, action)
    confirmEnd.value = false
    confirmStart.value = false
  } catch (error) {
    if (error instanceof PlanningError || error instanceof BackendError) toast.add({ title: t('Cannot {action} the task', { action: t(label(action)).toLowerCase() }), description: t(error.message), color: 'error' })
    else throw error
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <span v-if="control?.actions.length" class="inline-flex items-center gap-0.5" @click.stop @pointerdown.stop>
    <UButton
      v-for="action in control.actions"
      :key="action"
      size="xs"
      variant="soft"
      :color="ICONS[action].color"
      :icon="ICONS[action].icon"
      :aria-label="t('{action} task {name}', { action: t(label(action)), name: taskName })"
      :title="t(label(action))"
      :disabled="busy"
      :data-testid="`task-${action}`"
      @click="press(action)"
    />
    <!-- Running a task again asks first: it starts at once, not at its planned time. -->
    <UModal v-model:open="confirmStart" :title="t('Run {name} again?', { name: taskName })" :description="t('It stopped before it finished. The backend starts it again now.')">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Not yet')" @click="confirmStart = false" />
          <UButton color="success" :label="t('Yes, run')" :loading="busy" data-testid="confirm-start" @click="run('start')" />
        </div>
      </template>
    </UModal>
    <UModal v-model:open="confirmEnd" :title="t('End {name}?', { name: taskName })" :description="t('The task will be marked Ended. Its results and feedback are kept.')">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Cancel')" @click="confirmEnd = false" />
          <UButton color="error" :label="t('End task')" :loading="busy" @click="run('end')" />
        </div>
      </template>
    </UModal>
  </span>
</template>
