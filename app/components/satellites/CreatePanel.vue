<script setup lang="ts">
import { BackendError, type SpecNode } from '~/utils/backend/mapping'

const { state, loadSpecTree, expandedSatelliteId } = usePlanning()
const backendOn = !!useRuntimeConfig().public.backendEnabled
const { t } = useLocale()

// The satellite the task is created for: the one clicked on the page (or expanded), else the first.
const chosen = useState<string | null>('create:satellite', () => null)
const satellite = computed(() => state.value.satellites.find(s => s.id === chosen.value)
  ?? state.value.satellites.find(s => s.id === expandedSatelliteId.value)
  ?? state.value.satellites[0] ?? null)
const satelliteId = computed(() => satellite.value?.id ?? '')
watch(expandedSatelliteId, (id) => { if (id) chosen.value = id })

const error = ref<string | null>(null)

// Test item picker (backend mode): a searchable tree of the satellite's specification. Picking a leaf sends its id as testItemId.
const tree = ref<SpecNode[]>([])
const treeBusy = ref(false)
const treeError = ref<string | null>(null)
const keyword = ref('')
let treeRun = 0

interface TreeItem { label: string, value: string, icon: string, node?: SpecNode, defaultExpanded?: boolean, children?: TreeItem[], onSelect?: (e: Event) => void }
function toItems(nodes: SpecNode[]): TreeItem[] {
  return nodes.map(node => node.leaf
    ? { label: node.name + (node.version ? ` · ${node.version}` : '') + (node.stage ? ` · ${node.stage}` : ''), value: node.id, icon: node.important ? 'i-lucide-star' : 'i-lucide-flask-conical', node, onSelect: (e: Event) => e.preventDefault() }
    : { label: node.name, value: node.id, icon: 'i-lucide-folder', defaultExpanded: !!keyword.value.trim(), children: toItems(node.children), onSelect: (e: Event) => e.preventDefault() })
}
const items = computed(() => toItems(tree.value))

async function loadTree() {
  const run = ++treeRun
  treeBusy.value = true
  treeError.value = null
  try {
    const found = await loadSpecTree(satelliteId.value, keyword.value)
    if (run === treeRun) tree.value = found
  } catch (e) {
    if (run !== treeRun) return
    tree.value = []
    treeError.value = e instanceof BackendError ? t(e.message) : t('The test specification could not be loaded')
  } finally {
    if (run === treeRun) treeBusy.value = false
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
watch(keyword, () => { clearTimeout(timer); timer = setTimeout(loadTree, 300) })
onBeforeUnmount(() => clearTimeout(timer))

// A test item is dragged onto the box of its satellite; the Create task dialog then names the task and sets its hours.
const dragging = useState<{ satelliteId: string, id: string, name: string } | null>('create:drag', () => null)
const request = useState<{ satelliteId: string, id: string | null, name: string, date: string | null } | null>('create:request', () => null)
function onDragStart(event: DragEvent, node: SpecNode) {
  if (!satelliteId.value) return
  dragging.value = { satelliteId: satelliteId.value, id: node.id, name: node.name }
  event.dataTransfer?.setData('text/plain', node.name)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
}
const create = (node: SpecNode | null) => { if (satelliteId.value) request.value = { satelliteId: satelliteId.value, id: node?.id ?? null, name: node?.name ?? '', date: null } }
watch(satelliteId, () => { tree.value = []; if (backendOn) loadTree() })
onMounted(() => { if (backendOn && satelliteId.value) loadTree() })
</script>

<template>
  <div class="space-y-4">
    <UFormField :label="t('Satellite')">
      <p class="border border-default px-2.5 py-1.5" data-testid="create-satellite">{{ satellite ? satellite.name : '—' }}</p>
      <p class="mt-1 text-xs text-muted">{{ t('Click a satellite in the list to choose it.') }}</p>
    </UFormField>
    <UFormField v-if="backendOn" :label="t('Test item')">
      <div class="space-y-2">
        <UInput v-model="keyword" icon="i-lucide-search" :placeholder="t('Search the specification')" class="w-full" :loading="treeBusy" data-testid="spec-search" />
        <div class="max-h-[60vh] overflow-y-auto border border-default p-1" data-testid="spec-tree">
          <UAlert v-if="treeError" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="treeError" />
          <p v-else-if="!items.length" class="px-2 py-3 text-sm text-muted">{{ treeBusy ? t('Loading…') : t('No test items found for this satellite.') }}</p>
          <UTree v-else :items="items" :key="keyword">
            <template #item-label="{ item }">
              <span
                v-if="(item as TreeItem).node"
                draggable="true" class="flex-1 cursor-grab truncate active:cursor-grabbing" :data-spec="(item as TreeItem).value"
                @dragstart="onDragStart($event, (item as TreeItem).node!)" @dragend="dragging = null"
              >{{ item.label }}</span>
              <span v-else class="truncate">{{ item.label }}</span>
            </template>
            <template #item-trailing="{ item }">
              <UButton
                v-if="(item as TreeItem).node" size="xs" color="neutral" variant="ghost" icon="i-lucide-plus"
                :aria-label="t('Create a task from {name}', { name: item.label })" @click.stop="create((item as TreeItem).node!)"
              />
            </template>
          </UTree>
        </div>
        <p class="text-xs text-muted">{{ t('Drag a test item onto the satellite box to create a task.') }}</p>
      </div>
    </UFormField>
    <template v-else>
      <UButton block icon="i-lucide-plus" :label="t('Create task')" :disabled="!satelliteId" @click="create(null)" />
    </template>
  </div>
</template>
