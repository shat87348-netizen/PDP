<script setup lang="ts">
import { ganttGroups, ganttRange, latestFinishDate, summarize, weeksToCover } from '~/utils/planning/overview'
import { weekRange } from '~/utils/planning/time'

definePageMeta({ title: 'Overview' })

const { t } = useLocale()
const { state, today } = usePlanning()
const query = ref('')

const summaries = computed(() => summarize(state.value, query.value))
const groups = computed(() => ganttGroups(summaries.value))
const range = computed(() => ganttRange(groups.value, today.value))
const hasTasks = computed(() => state.value.tasks.length > 0)

// Equipment occupancy always counts a task once, however many groups show it. It starts at three weeks and
// extends to include the latest scheduled finish.
const occupancyStart = computed(() => weekRange(today.value, 1).start)
const occupancyWeeks = computed(() => weeksToCover(occupancyStart.value, latestFinishDate(state.value.tasks)))
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center gap-3">
      <UInput v-model="query" icon="i-lucide-search" :placeholder="t('Search satellite or task name')" class="w-full max-w-md" :aria-label="t('Search')" />
      <UButton v-if="query" color="neutral" variant="ghost" size="sm" :label="t('Clear')" @click="query = ''" />
    </div>

    <section class="space-y-3">
      <h2 class="text-lg font-semibold">{{ t('Task management') }}</h2>
      <p v-if="!summaries.length" class="text-sm text-muted">{{ t('No satellite or task matches “{query}”.', { query }) }}</p>
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <OverviewSatelliteSummaryCard v-for="s in summaries" :key="s.satellite.id" :summary="s" />
      </div>
    </section>

    <section class="space-y-3">
      <h2 class="text-lg font-semibold">{{ t('Task Gantt') }}</h2>
      <UEmpty v-if="!hasTasks" icon="i-lucide-gantt-chart" :title="t('No tasks yet')" :description="t('Create a test task on the Satellite Tasks page to see it here.')">
        <UButton to="/satellites" :label="t('Open Satellite Tasks')" />
      </UEmpty>
      <OverviewTaskGantt v-else-if="groups.length" :groups="groups" :start="range.start" :end="range.end" />
    </section>

    <section class="space-y-3">
      <div class="flex items-baseline gap-2">
        <h2 class="text-lg font-semibold">{{ t('Equipment occupancy') }}</h2>
        <span class="text-xs text-muted">{{ t('{weeks} weeks from {start}', { weeks: occupancyWeeks, start: occupancyStart }) }}</span>
        <UButton to="/equipment" class="ml-auto" color="neutral" variant="ghost" size="sm" :label="t('Equipment details')" trailing-icon="i-lucide-arrow-right" />
      </div>
      <EquipmentGrid :start="occupancyStart" :weeks="occupancyWeeks" compact />
    </section>
  </div>
</template>
