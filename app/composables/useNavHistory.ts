import { back, canGoBack, pageLabel, restorableContext, type MonitorView, type NavContext, type NavEntry, type WorkbenchScale } from '~/utils/navHistory'
import { todayDate } from '~/utils/planning/time'

/** Header "Back": history of page visits plus the page context (see utils/navHistory.ts). */
export function useNavHistory() {
  const stack = useState<NavEntry[]>('nav:stack', () => [])
  const route = useRoute()
  const { state, expandedSatelliteId, selectedTaskId } = usePlanning()
  const workbenchScale = useState<WorkbenchScale>('workbench:scale', () => 'hour')
  const monitorView = useState<MonitorView>('monitor:view', () => 'month')
  const monitorDate = useState<string>('monitor:date', () => todayDate())

  /** The live UI context; the history keeps the part that belongs to the page on top. */
  const live = computed<NavContext>(() => ({
    expandedSatelliteId: expandedSatelliteId.value,
    selectedTaskId: selectedTaskId.value,
    workbenchScale: workbenchScale.value,
    monitorView: monitorView.value,
    monitorDate: monitorDate.value
  }))

  const result = computed(() => back(stack.value, route.path))
  const canBack = computed(() => canGoBack(stack.value, route.path))
  const backLabel = computed(() => (result.value ? pageLabel(result.value.target.path) : null))

  /** Puts a saved context back into the UI, skipping anything that no longer exists. */
  function restore(entry: NavEntry) {
    const context = restorableContext(entry.context, entry.path, {
      satelliteIds: new Set(state.value.satellites.map(s => s.id)),
      taskIds: new Set(state.value.tasks.map(t => t.id))
    })
    if ('expandedSatelliteId' in context) expandedSatelliteId.value = context.expandedSatelliteId ?? null
    if ('selectedTaskId' in context) selectedTaskId.value = context.selectedTaskId ?? null
    if (context.workbenchScale) workbenchScale.value = context.workbenchScale
    if (context.monitorView) monitorView.value = context.monitorView
    if (context.monitorDate) monitorDate.value = context.monitorDate
  }

  async function goBack() {
    const r = back(stack.value, route.path)
    if (!r) return
    stack.value = r.stack
    restore(r.target)
    await navigateTo({ path: r.target.path, query: r.target.query })
  }

  return { stack, live, canBack, backLabel, goBack, restore }
}
