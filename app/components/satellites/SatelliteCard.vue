<script setup lang="ts">
import type { Satellite } from '~/types/planning'
import { countByStatus, taskHours } from '~/utils/planning/tasks'

const props = defineProps<{ satellite: Satellite }>()
const { t } = useLocale()

const { tasksOf, expandedSatelliteId, selectedTaskId } = usePlanning()
// Clicking a satellite chooses it as the one new tasks are created for (the Create task panel on the right).
const { isFavourite, toggleFavourite } = useSatelliteFilter()
const favourite = computed(() => isFavourite(props.satellite.id))
const chosen = useState<string | null>('create:satellite', () => null)
const isChosen = computed(() => chosen.value === props.satellite.id || (!chosen.value && expandedSatelliteId.value === props.satellite.id))
const tasks = computed(() => tasksOf(props.satellite.id))
const expanded = computed(() => expandedSatelliteId.value === props.satellite.id)
const summary = computed(() => countByStatus(tasks.value))
</script>

<template>
  <UCard :ui="{ header: expanded ? undefined : 'px-3 py-2 sm:px-3', body: expanded ? 'space-y-4' : 'space-y-2 px-3 py-2 sm:px-3' }" :class="[isChosen && 'ring-2 ring-primary', !expanded && 'cursor-pointer hover:bg-elevated/40']"
    :data-satellite="satellite.id" :data-chosen="isChosen"
    :title="expanded ? undefined : t('Click to edit this satellite')"
    @click="!expanded && (expandedSatelliteId = satellite.id)"
  >
    <template #header>
      <div class="flex items-center gap-x-2" :class="expanded && 'flex-wrap gap-y-2'">
        <button
          type="button"
          class="flex min-w-0 flex-1 gap-x-2 text-left focus-visible:outline-2 focus-visible:outline-primary" :class="expanded ? 'items-center' : 'flex-col items-start'"
          :aria-pressed="isChosen"
          :title="t('Click to create tasks for this satellite')"
          data-testid="choose-satellite"
          @click="chosen = satellite.id"
        >
          <h2 class="max-w-full font-semibold" :class="expanded ? 'truncate' : 'line-clamp-2 break-all'" :title="satellite.name">{{ satellite.name }}</h2>
          <span class="whitespace-nowrap text-xs text-muted">{{ tasks.length === 1 ? t('{n} task', { n: 1 }) : t('{n} tasks', { n: tasks.length }) }}</span>
        </button>
        <UButton
          size="xs" color="neutral" variant="ghost" :icon="'i-lucide-star'"
          :class="favourite ? 'text-primary [&_svg]:fill-current' : 'text-muted'" :aria-pressed="favourite" data-testid="favourite-toggle"
          :aria-label="favourite ? t('Remove {name} from the frequently used satellites', { name: satellite.name }) : t('Mark {name} as frequently used', { name: satellite.name })"
          :title="favourite ? t('Frequently used: click to remove') : t('Mark as frequently used')"
          @click.stop="toggleFavourite(satellite.id)"
        />
      </div>
    </template>

    <SatellitesDateBoard v-if="expanded" :satellite="satellite" />

    <!-- Collapsed: only the first three rows of task chips are shown; click anywhere on the card to edit it. -->
    <div v-else-if="tasks.length" class="flex max-h-[5.25rem] flex-wrap content-start gap-1.5 overflow-hidden text-xs" data-testid="collapsed-tasks">
      <span v-for="task in tasks" :key="task.id" class="max-w-full truncate border border-default px-2 py-1">{{ task.name }}</span>
    </div>
    <p v-else class="text-sm text-muted">{{ t('No tasks yet.') }}</p>

    <!-- Task status summary sits at the bottom of the card. -->
    <div v-if="expanded" class="flex flex-wrap items-center gap-2 border-t border-default pt-3">
      <span class="text-xs text-muted">{{ t('Status') }}</span>
      <SatellitesTaskStatusBadge v-for="[status, count] in summary" :key="status" :status="status" :count="count" />
      <span v-if="!summary.length" class="text-xs text-muted">{{ t('No tasks') }}</span>
    </div>

  </UCard>
</template>
