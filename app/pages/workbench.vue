<script setup lang="ts">
import type { TestTask } from '~/types/planning'
import { PlanningError } from '~/utils/planning/tasks'
import { blocking } from '~/utils/planning/validate'
import { addDays, isValidDate } from '~/utils/planning/time'
import { laneDate } from '~/utils/planning/arrange'
import { randomPlacement } from '~/utils/planning/workbench'
import type { Scale } from '~/components/workbench/Timeline.vue'

definePageMeta({ title: 'Manual Adjustment Workbench' })

const route = useRoute()
const router = useRouter()
const { state, today, issues, placeable, calendar, place, setOvertime, publish } = usePlanning()
const { t, dateTime } = useLocale()
const toast = useToast()

const queryDate = typeof route.query.date === 'string' && isValidDate(route.query.date) ? route.query.date : null
const date = ref(queryDate ?? today.value)
// Opened from a satellite's board: only that satellite's tasks, and only the ones waiting on this date.
const satelliteId = typeof route.query.satellite === 'string' ? route.query.satellite : null
const waiting = computed(() => placeable.value.filter(task => (!satelliteId || task.satelliteId === satelliteId) && laneDate(task) === date.value))
// There is no waiting list: a task with this date but no device or time is put on a random device at a random time.
const placing = new Set<string>()
watch(waiting, async (list) => {
  for (const task of list) {
    if (placing.has(task.id)) continue
    placing.add(task.id)
    try {
      const spot = randomPlacement(state.value, task, date.value, calendar)
      await place(task.id, spot.equipment, spot.startSlot)
    } catch (error) {
      if (error instanceof PlanningError) toast.add({ title: t('Cannot change the schedule'), description: t(error.message), color: 'error' })
      else throw error
    } finally { placing.delete(task.id) }
  }
}, { immediate: true })
watch(date, value => { if (isValidDate(value)) router.replace({ query: { ...route.query, date: value } }) })

// Kept in shared state so Back can bring the workbench up at the zoom it had.
const scale = useState<Scale>('workbench:scale', () => 'hour')
const scales: Array<{ value: Scale, label: string }> = [
  { value: 'day', label: 'Days' },
  { value: 'hour', label: 'Hours' },
  { value: 'half', label: '30 min' }
]
const editing = ref<TestTask | null>(null)

const blockingCount = computed(() => blocking(issues.value).length)
const hintCount = computed(() => issues.value.length - blockingCount.value)
const severityLabel = { block: 'Blocking', warning: 'Warning', hint: 'Advisory' } as const
const severityColor = { block: 'error', warning: 'warning', hint: 'neutral' } as const

function toggleOvertime(value: boolean) {
  try { setOvertime(value) } catch (error) {
    if (error instanceof PlanningError) toast.add({ title: t('Overtime stays on'), description: t(error.message), color: 'warning' })
    else throw error
  }
}

function complete() {
  publish()
  toast.add({
    title: t('Arrangement saved'),
    description: blockingCount.value
      ? t(blockingCount.value === 1 ? 'Saved for monitoring. {n} blocking issue must be fixed before those tasks can start.' : 'Saved for monitoring. {n} blocking issues must be fixed before those tasks can start.', { n: blockingCount.value })
      : t('The schedule is published to the monitoring views.'),
    color: blockingCount.value ? 'warning' : 'success'
  })
}
</script>

<template>
  <div class="flex min-h-full flex-col gap-3">
    <!-- Toolbar -->
    <div class="flex flex-wrap items-center gap-2">
      <UButton v-if="route.query.satellite" to="/satellites" icon="i-lucide-arrow-left" color="neutral" variant="ghost" size="sm" :label="t('Satellite tasks')" />
      <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" size="sm" :aria-label="t('Previous day')" @click="date = addDays(date, -1)" />
      <UInput v-model="date" type="date" size="sm" class="w-40" :aria-label="t('Date')" />
      <UButton icon="i-lucide-chevron-right" color="neutral" variant="outline" size="sm" :aria-label="t('Next day')" @click="date = addDays(date, 1)" />
      <UButton color="neutral" variant="outline" size="sm" :label="t('Today')" @click="date = today" />
      <UFieldGroup>
        <UButton v-for="s in scales" :key="s.value" size="sm" color="neutral" :variant="scale === s.value ? 'solid' : 'outline'" :label="t(s.label)" @click="scale = s.value" />
      </UFieldGroup>
      <div class="ml-auto flex items-center gap-3">
        <USwitch :model-value="state.overtimeEnabled" :label="t('Allow Overtime')" @update:model-value="toggleOvertime" />
        <UPopover>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            icon="i-lucide-triangle-alert"
            :label="t('{blocking} blocking · {other} other', { blocking: blockingCount, other: hintCount })"
          />
          <template #content>
            <div class="max-h-72 w-80 space-y-2 overflow-auto p-3 text-sm">
              <p v-if="!issues.length" class="text-muted">{{ t('No issues.') }}</p>
              <div v-for="(issue, i) in issues" :key="i" class="border border-default p-2">
                <UBadge :color="severityColor[issue.severity]" variant="subtle" size="sm" :label="t(severityLabel[issue.severity])" />
                <span class="ml-2 font-medium">{{ t(issue.title) }}</span>
                <p class="mt-1 text-muted">{{ t(issue.detail) }}</p>
              </div>
            </div>
          </template>
        </UPopover>
      </div>
    </div>

    <WorkbenchTimeline :scale="scale" :date="date" :satellite-id="satelliteId" @open="editing = $event" />

    <!-- Fixed action bar -->
    <div class="sticky bottom-0 -mx-4 mt-auto flex items-center justify-end gap-3 border-t border-default bg-default px-4 py-3 sm:-mx-6 sm:px-6">
      <span v-if="state.monitorPlan" class="text-xs text-muted">{{ t('Last saved {time} · v{version}', { time: dateTime(state.monitorPlan.savedAt), version: state.monitorPlan.version }) }}</span>
      <UButton icon="i-lucide-check" :label="t('Complete')" @click="complete" />
    </div>

    <WorkbenchScheduleModal :task="editing" @close="editing = null" />
  </div>
</template>
