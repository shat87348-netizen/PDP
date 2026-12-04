<script setup lang="ts">
import { firstDate } from '~/utils/planning/monitor'

const { t } = useLocale()
const { state, selectedTaskId, editMode } = usePlanning()
const treeDrag = useState<string | null>('monitor:tree-drag', () => null)
const hint = computed(() => (editMode.value ? t('Drag onto a day in a satellite row to create a copy there') : undefined))
const monitorDate = useState<string | null>('monitor:locate', () => null)
const query = ref('')
const collapsed = ref<Set<string>>(new Set())

const groups = computed(() => {
  const q = query.value.trim().toLowerCase()
  return state.value.satellites.map((satellite) => {
    const all = state.value.tasks.filter(t => t.satelliteId === satellite.id)
    const matchesOwner = !q || satellite.name.toLowerCase().includes(q)
    const tasks = all.filter(t => matchesOwner || t.id.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
    return { satellite, tasks }
  }).filter(g => g.tasks.length || !query.value.trim())
})

const toggle = (id: string) => {
  const next = new Set(collapsed.value)
  if (!next.delete(id)) next.add(id)
  collapsed.value = next
}

function locate(taskId: string) {
  selectedTaskId.value = taskId
  const task = state.value.tasks.find(t => t.id === taskId)
  const date = task && firstDate(task)
  if (date) monitorDate.value = date
}
</script>

<template>
  <div class="space-y-3 text-sm">
    <UInput v-model="query" icon="i-lucide-search" :placeholder="t('Satellite or task name')" class="w-full" />
    <p v-if="editMode" class="text-xs text-muted">{{ t('Drag a task onto a day in a satellite row: a new copy of it is created there. The original is kept.') }}</p>
    <p v-if="!groups.length" class="text-muted">{{ t('No matching tasks.') }}</p>
    <div class="columns-1 gap-8 md:columns-2 xl:columns-3">
    <div v-for="g in groups" :key="g.satellite.id" class="mb-3 break-inside-avoid">
      <button type="button" class="flex w-full items-center gap-1 py-1 text-left font-medium" :aria-expanded="!collapsed.has(g.satellite.id) || !!query" @click="toggle(g.satellite.id)">
        <UIcon :name="collapsed.has(g.satellite.id) && !query ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'" class="size-4" />
        {{ g.satellite.name }} <span class="text-xs font-normal text-muted">({{ g.tasks.length }})</span>
      </button>
      <ul v-if="!collapsed.has(g.satellite.id) || query" class="ml-2 border-l border-default pl-2">
        <li v-for="t in g.tasks" :key="t.id">
          <button
            type="button" :data-tree-task="t.id"
            :draggable="editMode"
            :title="hint"
            class="flex w-full items-center gap-2 px-1.5 py-1 text-left hover:bg-elevated"
            :class="[selectedTaskId === t.id && 'bg-elevated', editMode && 'cursor-grab']"
            @dragstart="treeDrag = t.id; $event.dataTransfer?.setData('text/plain', t.id)"
            @dragend="treeDrag = null"
            @click="locate(t.id)"
          >
            <span class="truncate">{{ t.name }}</span>
            <span class="ml-auto"><SatellitesTaskStatusBadge :status="t.status" /></span>
          </button>
        </li>
        <li v-if="!g.tasks.length" class="px-1.5 py-1 text-muted">{{ t('No tasks') }}</li>
      </ul>
    </div>
    </div>
  </div>
</template>
