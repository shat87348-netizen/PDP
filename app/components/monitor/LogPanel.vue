<script setup lang="ts">
import { hasFeedbackDialog } from '~/utils/planning/feedback'
import { isActive, liveLine, stepsOf, windowAround } from '~/utils/planning/live'
import type { StageStatus } from '~/types/planning'
import type { TestTask } from '~/types/planning'

/**
 * The log (right sidebar of Task Monitoring): every satellite with its tasks, fed live by the backend's
 * monitor stream. It lists every task, whatever its state (waiting, running, completed). It follows the search box and the
 * frequently used satellites above the chart, and clicking a task does what clicking its block in the chart does.
 */
const { state, live, selectedTaskId } = usePlanning()
const { matches, matchesTask } = useSatelliteFilter()
const { t } = useLocale()
const backendOn = !!useRuntimeConfig().public.backendEnabled
const feedbackTaskId = useState<string | null>('monitor:feedback-task', () => null)
// A task's steps: collapsed (the default) shows the ten steps before and after the current one; "Show all" lists every step.
const EDGE = 10
const showAll = ref<Set<string>>(new Set())
const toggleSteps = (id: string) => { const next = new Set(showAll.value); if (!next.delete(id)) next.add(id); showAll.value = next }
function viewOf(task: TestTask) {
  const steps = stepsOf(task, live.value[task.id])
  const w = windowAround(steps, EDGE)
  const all = showAll.value.has(task.id)
  return { steps, visible: all ? steps : w.visible, before: all ? 0 : w.before, after: all ? 0 : w.after, collapsible: w.before + w.after > 0 }
}
const connected = useState('monitor:connected', () => false)
const lastUpdate = useState<number | null>('monitor:last-update', () => null)
const STEP_COLOR: Record<StageStatus, string> = { not_started: 'text-muted', running: 'text-primary', succeeded: 'text-success', failed: 'text-error', interrupted: 'text-warning', skipped: 'text-muted' }
const stepLabel = (status: StageStatus) => t(status.replace('_', ' '))

// Order inside a satellite: what is happening first, finished work last.
const RANK: Record<string, number> = { running: 0, interrupted: 1, failed: 2, dispatched: 3, pending_dispatch: 4, pending_allocation: 5, pending_arrangement: 6, succeeded: 7, ended: 8, cancelled: 9 }
const groups = computed(() => state.value.satellites.map((satellite) => {
  const tasks = state.value.tasks
    .filter(task => task.satelliteId === satellite.id && matchesTask(satellite, task))
    .sort((a, b) => (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || a.name.localeCompare(b.name))
  return { satellite, tasks }
}).filter(g => g.tasks.length && matches(g.satellite, g.tasks)))

// Same as clicking the task's block in the chart: select it, and open its feedback dialog when it has one.
function open(task: TestTask) {
  selectedTaskId.value = task.id
  if (hasFeedbackDialog(task)) feedbackTaskId.value = task.id
}

</script>

<template>
  <div class="space-y-3 text-sm" data-testid="log-panel">
    <TaskDeleteBar />
    <div class="flex items-center justify-between gap-2">
      <span v-if="backendOn" class="flex items-center gap-1.5 text-xs text-muted" :title="connected ? t('Receiving live status from the backend') + (lastUpdate ? ' · ' + t('last update {time}', { time: new Date(lastUpdate).toLocaleTimeString() }) : '') : t('Not connected to the live status stream')">
        <span class="size-2" :class="connected ? 'bg-success' : 'bg-error'" />{{ connected ? t('Live') : t('Offline') }}
      </span>
    </div>
    <p v-if="!groups.length" class="text-muted">{{ t('Nothing to show.') }}</p>
    <div v-for="g in groups" :key="g.satellite.id" :data-log-satellite="g.satellite.id">
      <h3 class="py-1 font-medium">{{ g.satellite.name }}</h3>
      <ul class="border-l border-default pl-2">
        <li v-for="task in g.tasks" :key="task.id">
          <button
            type="button" :data-log-task="task.id"
            class="flex w-full items-start gap-2 px-1.5 py-1 text-left hover:bg-elevated"
            :class="selectedTaskId === task.id && 'bg-elevated'" @click="open(task)"
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate" :title="task.name">{{ task.name }}</span>
              <span v-if="!isActive(task) && liveLine(live[task.id])" class="block truncate text-xs text-muted">{{ liveLine(live[task.id]) }}</span>
            </span>
            <SatellitesTaskStatusBadge :status="task.status" />
          </button>
          <!-- The steps of a task that is being worked on are shown right under it, without a click. -->
          <ul v-if="isActive(task) && viewOf(task).steps.length" class="mb-1 ml-5 space-y-0.5 border-l border-default pl-2" :data-log-steps="task.id">
            <li v-if="viewOf(task).before" class="text-xs text-muted">{{ t('{n} earlier steps hidden', { n: viewOf(task).before }) }}</li>
            <li v-for="(step, i) in viewOf(task).visible" :key="`${i}:${step.name}`" class="flex items-baseline gap-3 text-xs" :data-step="step.status">
              <span class="min-w-0 flex-1 truncate" :title="step.name">{{ step.name }}</span>
              <span class="shrink-0" :class="STEP_COLOR[step.status]">{{ stepLabel(step.status) }}</span>
            </li>
            <li v-if="viewOf(task).after" class="text-xs text-muted">{{ t('{n} later steps hidden', { n: viewOf(task).after }) }}</li>
            <li v-if="viewOf(task).collapsible" class="py-0.5">
              <button type="button" class="text-xs text-primary underline" :data-testid="`steps-toggle-${task.id}`" @click="toggleSteps(task.id)">{{ showAll.has(task.id) ? t('Collapse') : t('Show all') }}</button>
            </li>
          </ul>
        </li>
      </ul>
    </div>
  </div>
</template>
