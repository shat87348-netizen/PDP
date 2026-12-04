import { BackendError } from '~/utils/backend/mapping'
import { PlanningError } from '~/utils/planning/tasks'

/** Monitor edits with user feedback: returns true when the change was applied. */
export function useMonitorEdit() {
  const { editMode, selectedTaskId, placeTreeTask, moveInMonitor, moveSelectionToToday } = usePlanning()
  const treeDrag = useState<string | null>('monitor:tree-drag', () => null)
  const toast = useToast()
  const { t } = useLocale()

  function fail(error: unknown, title: string): false {
    if (error instanceof PlanningError || error instanceof BackendError) toast.add({ title, description: t(error.message), color: 'error' })
    else throw error
    return false
  }

  function move(taskId: string, deltaSlots: number): boolean {
    if (deltaSlots === 0) return false
    try {
      const issues = moveInMonitor(taskId, deltaSlots)
      const blocking = issues.filter(i => i.severity === 'block')
      toast.add({
        title: t('{id} moved', { id: taskId }),
        description: issues.length ? issues.map(i => t(i.title)).join(' · ') : undefined,
        color: blocking.length ? 'error' : issues.length ? 'warning' : 'success'
      })
      return true
    } catch (error) { return fail(error, t('Cannot move {id}', { id: taskId })) }
  }

  function moveToTodayBatch(taskIds: string[]): boolean {
    try {
      moveSelectionToToday(taskIds)
      toast.add({ title: t(taskIds.length === 1 ? '{n} task moved to today' : '{n} tasks moved to today', { n: taskIds.length }), description: t('They form a new line that can be started from its head task.'), color: 'success' })
      return true
    } catch (error) { return fail(error, t('Cannot move to today')) }
  }

  /** Drop from the task tree: `slotInDay` is a 30-minute start from the day view, null from the month view. */
  async function place(satelliteId: string, date: string, slotInDay: number | null): Promise<boolean> {
    const taskId = treeDrag.value
    treeDrag.value = null
    if (!taskId || !editMode.value) return false
    try {
      const result = await placeTreeTask(taskId, satelliteId, date, slotInDay)
      const blocking = result.issues.filter(i => i.severity === 'block')
      selectedTaskId.value = result.task.id
      toast.add({
        title: t('New task {id} created from {from}', { id: result.task.name, from: taskId }),
        description: [t('The original task and its history are kept. Start it from its own line.'), ...result.issues.map(i => t(i.title))].filter(Boolean).join(' · ') || undefined,
        color: blocking.length ? 'error' : result.issues.length ? 'warning' : 'success'
      })
      return true
    } catch (error) { return fail(error, t('Cannot place {id}', { id: taskId })) }
  }

  return { editMode, treeDrag, move, moveToTodayBatch, place, fail }
}
