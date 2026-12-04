<script setup lang="ts">
import { feedbackProgress } from '~/utils/planning/feedback'
import { PlanningError } from '~/utils/planning/tasks'
import type { StageStatus } from '~/types/planning'

const taskId = useState<string | null>('monitor:feedback-task', () => null)
const { state, live, refreshFeedback } = usePlanning()
const { t, dateTime } = useLocale()
const toast = useToast()
const loading = ref(false)

const task = computed(() => state.value.tasks.find(t => t.id === taskId.value) ?? null)
const progress = computed(() => feedbackProgress(task.value?.feedback ?? null))
const open = computed({ get: () => task.value != null, set: (v) => { if (!v) taskId.value = null } })

const STAGE_COLOR: Record<StageStatus, 'neutral' | 'primary' | 'success' | 'error' | 'warning' | 'info'> = {
  not_started: 'neutral', running: 'primary', succeeded: 'success', failed: 'error', interrupted: 'warning', skipped: 'info'
}
const label = (s: StageStatus) => t(s.replace('_', ' '))

async function refresh() {
  if (!task.value) return
  loading.value = true
  try { await refreshFeedback(task.value.id) } catch (error) {
    const description = error instanceof PlanningError ? t(error.message) : (error as { statusMessage?: string })?.statusMessage ?? t('The report could not be loaded.')
    toast.add({ title: t('Refresh failed'), description, color: 'error' })
  } finally { loading.value = false }
}

// Open with whatever we already have; fetch when nothing has arrived yet.
watch(taskId, (id) => { if (id && !task.value?.feedback) void refresh() }, { immediate: true })
</script>

<template>
  <UModal v-model:open="open" :title="task ? t('Feedback · {name}', { name: task.name }) : t('Feedback')" :ui="{ content: 'max-w-3xl' }">
    <template #body>
      <div v-if="task" class="space-y-4">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <SatellitesTaskStatusBadge :status="task.status" />
          <span v-if="progress" class="text-muted">{{ t(progress.label) }}</span>
          <span v-if="task.feedback?.receivedAt" class="text-xs text-muted">{{ t('Received {time} · {source}', { time: dateTime(task.feedback.receivedAt), source: t(task.feedback.source) }) }}</span>
          <UButton class="ml-auto" size="sm" color="neutral" variant="outline" icon="i-lucide-refresh-cw" :label="t('Refresh Feedback')" :loading="loading" @click="refresh" />
        </div>
        <UProgress v-if="progress" :model-value="progress.completed" :max="progress.total" />
        <p v-if="!task.feedback" class="text-sm text-muted">{{ live[task.id]?.taskState ? t('The backend lists this task as {state}; no step has started yet.', { state: live[task.id]!.taskState! }) : t('No report has arrived from the downstream system yet.') }}</p>
        <ol v-else class="grid gap-2 sm:grid-cols-2">
          <li v-for="(stage, i) in task.feedback.stages" :key="stage.id" class="border border-default p-2.5 text-sm" :data-stage="stage.status">
            <div class="flex items-center gap-2">
              <span class="text-xs text-muted">{{ i + 1 }}</span>
              <span class="font-medium">{{ t(stage.name) }}</span>
              <UBadge class="ml-auto" size="sm" variant="subtle" :color="STAGE_COLOR[stage.status]" :label="label(stage.status)" />
            </div>
            <p v-if="stage.detail" class="mt-1 text-xs text-muted">{{ t(stage.detail) }}</p>
          </li>
        </ol>
        <div class="flex flex-wrap gap-1.5 text-xs text-muted">
          {{ t('Legend:') }}
          <UBadge v-for="(color, status) in STAGE_COLOR" :key="status" size="sm" variant="subtle" :color="color" :label="label(status)" />
        </div>
      </div>
    </template>
  </UModal>
</template>
