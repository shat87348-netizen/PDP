<script setup lang="ts">
import type { SatelliteSummary } from '~/utils/planning/overview'

const props = defineProps<{ summary: SatelliteSummary }>()
const { t } = useLocale()
const { expandedSatelliteId, selectedTaskId } = usePlanning()

function open() {
  expandedSatelliteId.value = props.summary.satellite.id
  selectedTaskId.value = props.summary.running[0]?.id ?? props.summary.tasks[0]?.id ?? null
  return navigateTo('/satellites')
}
</script>

<template>
  <UCard :ui="{ body: 'space-y-3' }" :data-summary="summary.satellite.id" class="cursor-pointer transition hover:bg-elevated/50" @click="open">
    <div class="flex items-center gap-2">
      <h3 class="font-semibold">{{ summary.satellite.name }}</h3>
      <span class="ml-auto text-sm text-muted">{{ summary.total === 1 ? t('{n} task', { n: 1 }) : t('{n} tasks', { n: summary.total }) }}</span>
    </div>
    <dl class="grid grid-cols-3 gap-2 text-center text-sm">
      <div class="bg-elevated/60 p-2"><dd class="text-lg font-semibold">{{ summary.running.length }}</dd><dt class="text-xs text-muted">{{ t('Running') }}</dt></div>
      <div class="bg-elevated/60 p-2"><dd class="text-lg font-semibold">{{ summary.pendingArrangement }}</dd><dt class="text-xs text-muted">{{ t('To arrange') }}</dt></div>
      <div class="bg-elevated/60 p-2"><dd class="text-lg font-semibold">{{ summary.pendingAllocation }}</dd><dt class="text-xs text-muted">{{ t('To allocate') }}</dt></div>
    </dl>
    <p v-if="summary.running.length" class="text-xs text-muted">{{ t('Now:') }} <span>{{ summary.running.map(task => task.name).join(', ') }}</span></p>
  </UCard>
</template>
