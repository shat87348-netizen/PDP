import type { PlanningState, TestTask } from '~/types/planning'
import { PlanningError } from '~/utils/planning/tasks'
import { initialState } from '~/utils/planning/initial'
import { createTask, deleteTask as removeTask, deleteTaskDay as removeDay, validateNewTask, type NewTaskInput } from '~/utils/planning/tasks'
import { applySatelliteCatalog } from '~/utils/planning/satellites'
import { completeArrangement, laneDate, moveTask, setRequestedDate, updateRelations, type ArrangementResult } from '~/utils/planning/arrange'
import { dayIndex, todayDate } from '~/utils/planning/time'
import { scheduleFromBoard, tasksWithoutDevice } from '~/utils/planning/boardSchedule'
import { DEMO_CALENDAR } from '~/utils/planning/calendar'
import { isScheduleEditable, placeableTasks, placeTask, setTaskRun, publishPlan, resizeTask, setOvertimeEnabled, setTaskSchedule, shiftTask, type ManualSchedule } from '~/utils/planning/workbench'
import { validateTasks } from '~/utils/planning/validate'
import { ACTION_LABELS, controlTask, executionLines, taskControls, type TaskControl } from '~/utils/planning/execution'
import { monitorShift, moveToToday } from '~/utils/planning/monitorEdit'
import { placeFromTree, type Placement } from '~/utils/planning/treePlacement'
import { syncToPlan } from '~/utils/planning/monitorEdit'
import { MINUTES_PER_DAY, parseClock, roleOf, setLinkInterval, setPlannedHours, setTiming, taskTimes, timingProblems, type TimingInput } from '~/utils/planning/timing'
import { applyStrategy, parseStrategy, strategyImpact, type StrategyInput } from '~/utils/planning/settings'
import { applyLiveStatuses, feedbackFromLive, type LiveState } from '~/utils/planning/live'
import { BackendError, boardPositionFromBackend, controlRequest, boardPositionToBackend, monitorPositionFromBackend, monitorPositionToBackend, satelliteFromBackend, specTreeFromBackend, strategyFromBackend, strategyToBackend, taskFromBackend, taskToBackend, type BackendGlobalConfig, type BackendPosition, type BackendSatellite, type BackendSpecNode, type BackendTask, type SpecNode } from '~/utils/backend/mapping'
import { setMilestone } from '~/utils/planning/workbench'
import { applyBackendPositions, setBoardPosition, setChartWidth, setColumnScales, setMonitorPosition } from '~/utils/planning/positions'
import type { BoardPosition } from '~/types/planning'
import type { Issue } from '~/utils/planning/validate'
import type { LineAction } from '~/types/planning'

/** Saves of one position are sent in order (a later drop must not be overtaken by an earlier one). */
const positionQueues = new Map<string, Promise<unknown>>()
/** Booking failures already written to the log (task id | reason). */
const reportedBookings = new Set<string>()
let lastPositionWarning = 0

/** Runs the jobs with at most `size` in flight at once. */
async function runPool(jobs: Array<() => Promise<void>>, size: number): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, async () => {
    while (next < jobs.length) await jobs[next++]!()
  }))
}

/** Single source of truth for planning data (persisted by plugins/planning-storage.client.ts). */
export function usePlanning() {
  const backend = useBackend()
  const { t } = useLocale()
  const { add: log } = useRealtimeLog()
  const toast = useToast()
  const state = useState<PlanningState>('planning', initialState)
  const expandedSatelliteId = useState<string | null>('planning:expanded', () => null)
  const selectedTaskId = useState<string | null>('planning:selected-task', () => null)
  /** The day of the clicked block, so a multi-day task can lose just that day. */
  const selectedDay = useState<string | null>('planning:selected-day', () => null)
  const refreshing = useState('planning:refreshing', () => false)
  const draggingTaskId = useState<string | null>('planning:dragging', () => null)
  /** The latest run state of each task from the backend's monitor stream (stages, results); empty when there is no stream. */
  const live = useState<Record<string, LiveState>>('monitor:live', () => ({}))
  /** Takes over what the monitor stream reports: the run status of each task it names, and its stages. */
  function applyLive(map: Record<string, LiveState>) {
    if (!Object.keys(map).length) return
    live.value = { ...live.value, ...map }
    const now = new Date().toISOString()
    const result = applyLiveStatuses(state.value.tasks, map, now)
    // The published plan (the monitoring views, the lines and their Start/Stop buttons) shows the backend's states too, not what an
    // earlier session saved.
    const plan = state.value.monitorPlan && applyLiveStatuses(state.value.monitorPlan.tasks, map, now)
    if (result.changed || plan?.changed) {
      state.value = { ...state.value, tasks: result.tasks, monitorPlan: plan?.changed ? { ...state.value.monitorPlan!, tasks: plan.tasks } : state.value.monitorPlan }
    }
  }
  /** Today in the plant time zone. */
  const today = useState('planning:today', () => todayDate())

  const satellites = computed(() => state.value.satellites)
  const selectedTask = computed<TestTask | null>(() => state.value.tasks.find(t => t.id === selectedTaskId.value) ?? null)
  const tasksOf = (satelliteId: string) => state.value.tasks.filter(t => t.satelliteId === satelliteId)

  /**
   * Creates the task, expands its satellite and selects it. Throws PlanningError on invalid input. In backend mode the
   * backend creates it (and chooses its id); nothing is added here unless the backend accepted it.
   */
  async function addTask(input: NewTaskInput): Promise<TestTask> {
    let task: TestTask
    if (backend.enabled) {
      const { satellite, name, hours, startTime, predecessors, date } = validateNewTask(state.value, input)
      // The start date is the board cell the item was dropped on, sent with the task (not in a second call).
      const saved = await backend.call<BackendTask>('POST', '/task/save', { body: { satId: satellite.id, name, startDate: date, duration: hours, predecessorTaskIds: predecessors, startTime: startTime ? `${startTime}:00` : null, timeInterval: startTime ? null : state.value.strategy.taskIntervalMinutes * 60, ...(input.testItemId ? { testItemId: input.testItemId } : {}) } })
      task = taskFromBackend(saved, state.value.strategy)
      // What was chosen here stands if the answer leaves it out (the save answer may not carry every field).
      if (task.startTime == null && startTime) task = { ...task, startTime }
      state.value = { ...state.value, tasks: [...state.value.tasks, task] }
    } else {
      const result = createTask(state.value, input)
      state.value = result.state
      task = result.task
    }
    expandedSatelliteId.value = task.satelliteId
    selectedTaskId.value = task.id
    syncBoard(task.satelliteId)
    return task
  }

  /** The backend's test specification tree for one satellite, optionally filtered by a keyword. */
  async function loadSpecTree(satelliteId: string, keyword = ''): Promise<SpecNode[]> {
    const query: Record<string, string> = { satId: satelliteId }
    if (keyword.trim()) query.keyword = keyword.trim()
    const tree = await backend.call<BackendSpecNode[] | null>('GET', '/testSpecification/tree', { query, emptyOk: true })
    // The real server answered HTTP 202 with no body at first: the tree is not there yet, which is not the same as an empty tree.
    if (tree === null) throw new BackendError('The test specification is not ready yet. Try again in a moment.')
    return specTreeFromBackend(tree)
  }

  async function refreshSatellites(): Promise<number> {
    refreshing.value = true
    try {
      // The satellite list always comes from the backend: the front end simulates nothing.
      if (!backend.enabled) throw new PlanningError('No backend is configured (set NUXT_BACKEND_URL)')
      const incoming = (await backend.call<BackendSatellite[]>('GET', '/satellite/all')).map(satelliteFromBackend)
      state.value = applySatelliteCatalog(state.value, incoming)
      return incoming.length
    } finally {
      refreshing.value = false
    }
  }

  function toggleExpanded(satelliteId: string) {
    expandedSatelliteId.value = expandedSatelliteId.value === satelliteId ? null : satelliteId
  }

  // Each action either applies fully or throws (PlanningError for a broken rule, BackendError when the backend refuses) and
  // leaves the state untouched. In backend mode the change is computed here first, sent to the backend, and kept only once
  // the backend has accepted it. The backend stores a task's date, duration, name and prerequisites; what only the app
  // knows (devices, times, status) is kept as the app computed it.
  const taskIn = (next: PlanningState, id: string) => next.tasks.find(t => t.id === id)!
  /** Put the backend's answer for one task into `next`, keeping the app-only parts of the task. */
  function withSaved(next: PlanningState, saved: BackendTask): PlanningState {
    return { ...next, tasks: next.tasks.map(t => t.id === saved.id ? taskFromBackend(saved, next.strategy, t) : t) }
  }
  const sendSchedule = (id: string, date: string | null) => backend.call<BackendTask>('POST', `/task/${encodeURIComponent(id)}/${date ? 'schedule' : 'unschedule'}`, date ? { body: { startDate: date } } : {})

  /**
   * Save the prerequisites drawn on the board. A task losing its last line becomes a follow-on task without a line (shown on the
   * board; Complete Arrangement refuses it until it gets one or a start time).
   */
  async function saveRelations(taskId: string, predecessors: string[]): Promise<void> {
    await sendTask(updateRelations(state.value, taskId, predecessors), taskId)
    syncBoard(satelliteOf(taskId))
  }
  /** Save how a task starts (see setTiming): a lead task's start time, or a follow-on task's prerequisites. */
  async function saveTiming(taskId: string, input: TimingInput): Promise<void> {
    await sendTask(setTiming(state.value, taskId, input), taskId)
    syncBoard(satelliteOf(taskId))
  }
  /** The interval of the lines into a task: POST /task/save with its `timeInterval` (seconds; null = the global interval). */
  async function saveLinkInterval(taskId: string, predecessorId: string, minutes: number | string | null): Promise<void> {
    await sendTask(setLinkInterval(state.value, taskId, predecessorId, minutes), taskId)
    syncBoard(satelliteOf(taskId))
  }
  /** A task's planned duration in whole hours: POST /task/save with its `duration`. */
  async function saveDuration(taskId: string, hours: number): Promise<void> {
    await sendTask(setPlannedHours(state.value, taskId, hours), taskId)
    syncBoard(satelliteOf(taskId))
  }
  async function sendTask(next: PlanningState, taskId: string): Promise<void> {
    if (!backend.enabled) { state.value = next; return }
    const saved = await backend.call<BackendTask>('POST', '/task/save', { body: taskToBackend(taskIn(next, taskId), next.strategy.taskIntervalMinutes) })
    state.value = withSaved(next, saved)
  }
  async function requestDate(taskId: string, date: string | null): Promise<void> {
    const next = setRequestedDate(state.value, taskId, date)
    state.value = backend.enabled ? withSaved(next, await sendSchedule(taskId, date)) : next
    syncBoard(satelliteOf(taskId))
  }
  /**
   * Drag a booked task to another date. A first task keeps its start time on the new date (and the tasks after it follow); a
   * follow-on task takes its date from the tasks before it, so it stays where they put it. Other tasks are re-allocated from that date.
   */
  async function moveToDate(taskId: string, date: string): Promise<void> {
    const task = taskIn(state.value, taskId)
    const role = roleOf(task)
    let next: PlanningState
    if (role === 'lead') next = setTaskRun(state.value, taskId, task.equipment ?? DEMO_CALENDAR.catalog[0]!, Math.floor((dayIndex(date) * MINUTES_PER_DAY + parseClock(task.startTime)!) / 30), task.baseSlots)
    else if (task.predecessors.length) next = state.value
    else next = moveTask(state.value, taskId, date, today.value)
    if (next !== state.value) state.value = backend.enabled ? withSaved(next, await sendSchedule(taskId, laneDate(taskIn(next, taskId)))) : next
    syncBoard(satelliteOf(taskId))
  }
  const satelliteOf = (taskId: string) => state.value.tasks.find(t => t.id === taskId)?.satelliteId ?? null
  /**
   * Book the tasks of a satellite (or all) at the times the board works out and put them into the monitoring plan (see
   * scheduleFromBoard). Date changes go to the backend like any schedule change.
   */
  function syncBoard(satelliteId: string | null, keepScheduled = false) {
    const only = satelliteId ? state.value.tasks.filter(t => t.satelliteId === satelliteId).map(t => t.id) : undefined
    const result = scheduleFromBoard(state.value, { only, keepScheduled })
    if (result.state !== state.value) commit(result.state)
    // Tasks that could not be booked are named in the log (once per reason), so a blank date in Task Monitoring has an explanation.
    for (const { id, reason } of result.failed) {
      const task = state.value.tasks.find(x => x.id === id)
      const key = `${id}|${reason}`
      if (!task || reportedBookings.has(key)) continue
      reportedBookings.add(key)
      log('warning', t('Not booked for Task Monitoring: {reason}', { reason: t(reason) }), { satellite: state.value.satellites.find(x => x.id === task.satelliteId)?.name ?? '', task: task.name, status: task.status })
    }
  }
  /** Complete Arrangement. `unsaved` lists tasks whose new date the backend did not accept (the local arrangement is kept). */
  async function arrange(satelliteId: string): Promise<ArrangementResult & { unsaved: string[] }> {
    // Checked before anything is saved: every waiting task has a start time (lead) or a prerequisite (follow-on).
    const problems = timingProblems(state.value.tasks.filter(t => t.satelliteId === satelliteId && !t.arranged && t.status === 'pending_arrangement'))
    if (problems.length) throw new PlanningError(`Draw a line to each follow-on task from the task it follows, or give it a start time: ${problems.map(p => p.task.name).join(', ')}`)
    const result = completeArrangement(state.value, satelliteId, today.value)
    let next = result.state
    const unsaved: string[] = []
    if (backend.enabled) {
      for (const id of result.scheduled) {
        try { next = withSaved(next, await sendSchedule(id, laneDate(taskIn(next, id)))) } catch (error) { unsaved.push(`${id} (${error instanceof Error ? error.message : 'not saved'})`) }
      }
    }
    state.value = next
    return { ...result, state: next, unsaved }
  }
  /** The tasks of a satellite that the board's Save books: not cancelled, not started, with a date. */
  const boardTasks = (satelliteId: string) => state.value.tasks.filter(t => t.satelliteId === satelliteId && t.status !== 'cancelled' && isScheduleEditable(t) && laneDate(t) != null)
  /**
   * Before the board's Save: every task needs its start (a first task its start time, a follow-on task a line), else this throws
   * naming them. Returns the tasks that have no device yet, so Save can ask whether to give them random ones.
   */
  function checkBoardSave(satelliteId: string): TestTask[] {
    const tasks = boardTasks(satelliteId)
    if (!tasks.length) throw new PlanningError('There are no tasks with a date to save')
    const problems = timingProblems(tasks)
    if (problems.length) throw new PlanningError(`Draw a line to each follow-on task from the task it follows, or give it a start time: ${problems.map(p => p.task.name).join(', ')}`)
    return tasksWithoutDevice(state.value, tasks.map(t => t.id))
  }
  /**
   * The board's Save (month view): book every dated task of the satellite at its time (a first task at its start time, a follow-on
   * task at its expected start) and publish it to Task Monitoring; tasks without a device get a random free one. New dates go to the
   * backend. Returns how many were booked.
   */
  function saveBoard(satelliteId: string): { booked: string[], failed: Array<{ id: string, reason: string }> } {
    checkBoardSave(satelliteId)
    const result = scheduleFromBoard(state.value, { only: boardTasks(satelliteId).map(t => t.id), assignDevices: true })
    if (result.state !== state.value) commit(result.state)
    return { booked: result.booked, failed: result.failed }
  }
  /**
   * Backend mode: read the saved block positions. The backend returns one task and module per call, so this makes up to two
   * calls per task, six at a time. "No position" is a normal answer. A task whose position cannot be read keeps its local one.
   */
  async function loadPositions(): Promise<string[]> {
    const board: Record<string, BoardPosition | null> = {}
    const monitor: Record<string, number | null> = {}
    let failed = 0
    const none = (error: unknown) => error instanceof BackendError && (error.code === 400 || error.code === 404)
    const jobs: Array<() => Promise<void>> = []
    for (const task of state.value.tasks) {
      if (laneDate(task) != null) {
        jobs.push(async () => {
          try { board[task.id] = boardPositionFromBackend(await backend.call<BackendPosition | null>('GET', '/task/position', { query: { taskId: task.id, moduleType: 'TaskManage' } })) } catch (error) { if (none(error)) board[task.id] = null; else failed++ }
        })
      }
      if (task.arranged && task.segments.length) {
        jobs.push(async () => {
          try { monitor[task.id] = monitorPositionFromBackend(await backend.call<BackendPosition | null>('GET', '/task/position', { query: { taskId: task.id, moduleType: 'TaskMonitor' } })) } catch (error) { if (none(error)) monitor[task.id] = null; else failed++ }
        })
      }
    }
    await runPool(jobs, 6)
    state.value = applyBackendPositions(state.value, board, monitor)
    return failed ? [`Positions: ${failed} could not be loaded`] : []
  }
  /** Delete a task. Nothing is checked here: the backend answers whether it may go. */
  async function deleteTask(taskId: string): Promise<void> {
    const next = removeTask(state.value, taskId)
    if (backend.enabled) await backend.call('DELETE', `/task/${encodeURIComponent(taskId)}`)
    state.value = next
    if (selectedTaskId.value === taskId) selectedTaskId.value = null
  }
  /** Delete only one day of a multi-day task (the whole task when it has no other day). */
  async function deleteTaskDay(taskId: string, date: string): Promise<void> {
    const next = removeDay(state.value, taskId, date)
    if (!next.tasks.some(t => t.id === taskId)) return deleteTask(taskId)
    commit(next) // when the first day went, the task now starts later and the backend is told
  }
  /**
   * Backend mode: replace the task list with the backend's. Tasks the backend knows keep what only the app knows (see
   * taskFromBackend); tasks it does not know are dropped. Nothing is applied if any task cannot be understood.
   */
  async function loadTasks(): Promise<number> {
    const groups = await backend.call<Array<{ satId: string, tasks?: BackendTask[] }>>('GET', '/task/list')
    const current = new Map(state.value.tasks.map(t => [t.id, t]))
    const planned = new Map((state.value.monitorPlan?.tasks ?? []).map(t => [t.id, t]))
    const mapped = groups.flatMap(g => g.tasks ?? []).map(dto => taskFromBackend(dto, state.value.strategy, current.get(dto.id)))
      // The backend returns no prerequisites, so a task without any here takes them from the saved monitoring plan (which
      // updateRelations keeps in step), so the board shows the same links as the monitor.
      .map((t) => {
        const fromPlan = planned.get(t.id)?.predecessors ?? []
        return t.predecessors.length || !fromPlan.length ? t : { ...t, predecessors: [...fromPlan], relationsConfigured: true }
      })
    const known = new Set(mapped.map(t => t.id))
    // A prerequisite must be another task of the same satellite that exists; anything else the backend sends is dropped.
    const satOf = new Map(mapped.map(t => [t.id, t.satelliteId]))
    const tasks = mapped.map(t => ({ ...t, predecessors: t.predecessors.filter(p => p !== t.id && satOf.get(p) === t.satelliteId) }))
    const plan = state.value.monitorPlan
    state.value = { ...state.value, tasks, monitorPlan: plan && { ...plan, tasks: plan.tasks.filter(t => known.has(t.id)) } }
    return tasks.length
  }

  // Workbench actions: same contract (apply fully or throw PlanningError).
  /**
   * Keeps a schedule change made here (workbench, monitor) and, with the backend, tells it the new START DATE of every task whose
   * date changed (POST /task/{id}/schedule, or /unschedule when a task lost its date). Devices and times are only known here: the
   * backend has no call for them. A change the backend refuses is undone for that task and the reason is shown and logged.
   */
  function commit(next: PlanningState) {
    const before = state.value
    state.value = next
    if (!backend.enabled) return
    for (const task of next.tasks) {
      const old = before.tasks.find(x => x.id === task.id)
      if (!old || laneDate(task) === laneDate(old)) continue
      const date = laneDate(task)
      const satellite = next.satellites.find(s => s.id === task.satelliteId)?.name ?? ''
      sendSchedule(task.id, date)
        .then(() => log('success', t(date ? 'Date saved: {date}' : 'Date removed', { date: date ?? '' }), { satellite, task: task.name, status: task.status }))
        .catch((error) => {
          const reason = error instanceof Error ? t(error.message) : String(error)
          log('error', t('The backend did not accept the new date: {reason}', { reason }), { satellite, task: task.name, status: task.status })
          toast.add({ title: t('The new date of {id} was not saved', { id: task.name }), description: reason, color: 'error' })
          const restore = (list: TestTask[]) => list.map(x => x.id === task.id ? old : x)
          state.value = { ...state.value, tasks: restore(state.value.tasks), monitorPlan: state.value.monitorPlan && { ...state.value.monitorPlan, tasks: restore(state.value.monitorPlan.tasks) } }
        })
    }
  }
  const shift = (id: string, delta: number, equipment?: string) => commit(shiftTask(state.value, id, delta, equipment))
  const resize = (id: string, index: number, edge: 'start' | 'end', delta: number) => commit(resizeTask(state.value, id, index, edge, delta))
  const place = (id: string, equipment: string, startSlot: number) => commit(placeTask(state.value, id, equipment, startSlot))
  const setSchedule = (id: string, input: ManualSchedule) => commit(setTaskSchedule(state.value, id, input))
  /** Book a task as one continuous run from its start (see setTaskRun): the edit dialog's Save. */
  const setRun = (id: string, input: ManualSchedule) => commit(setTaskRun(state.value, id, input.equipment, input.startSlot, input.durationSlots))
  const setOvertime = (enabled: boolean) => { state.value = setOvertimeEnabled(state.value, enabled) }
  const publish = () => { state.value = publishPlan(state.value) }
  /** When each task starts and ends: lead tasks at their start time, follow-on tasks the strategy's interval after their prerequisites. */
  const times = computed(() => taskTimes(state.value.tasks, state.value.strategy.taskIntervalMinutes))
  const issues = computed(() => validateTasks(state.value.tasks, state.value.strategy, DEMO_CALENDAR))
  const placeable = computed(() => placeableTasks(state.value.tasks))

  // Monitoring
  const lines = computed(() => state.value.monitorPlan ? executionLines(state.value.monitorPlan, state.value.monitorRuns, today.value) : [])
  /** The buttons of each task working today (see taskControls): every task is run, stopped, continued or ended on its own. */
  const controls = computed(() => state.value.monitorPlan ? taskControls(state.value.monitorPlan, state.value.monitorRuns, today.value) : new Map<string, TaskControl>())
  /**
   * Run, stop, continue or end one task. The change is checked first (a PlanningError leaves everything as it was). In backend
   * mode the task is sent with `PUT /task/control`, and the change is made only once the backend accepted it. It is then applied
   * to the state as it is *now*, so what the live stream reported while the call was under way is kept, not overwritten.
   */
  async function runTask(taskId: string, action: LineAction): Promise<void> {
    controlTask(state.value, taskId, action, today.value) // throws when the task cannot do this now
    const task = state.value.tasks.find(x => x.id === taskId)!
    const where = { satellite: state.value.satellites.find(s => s.id === task.satelliteId)?.name ?? '', task: task.name }
    const label = ACTION_LABELS[action]
    if (backend.enabled) {
      try {
        await backend.call('PUT', '/task/control', { body: controlRequest(task.id, task.satelliteId, action) })
        log('info', t('{action} sent', { action: t(label) }), { ...where, status: task.status })
      } catch (e) {
        log('error', t('{action} was refused: {reason}', { action: t(label), reason: e instanceof Error ? t(e.message) : String(e) }), { ...where, status: task.status })
        throw e
      }
    }
    // The stream may already report the new state (then the action no longer applies and its word stands).
    try { state.value = controlTask(state.value, taskId, action, today.value) } catch (e) { if (!(e instanceof PlanningError)) throw e }
  }
  /** Reads the latest downstream report (live service when configured, demo data otherwise) and applies it. */
  async function refreshFeedback(taskId: string): Promise<void> {
    const task = state.value.tasks.find(t => t.id === taskId)
    if (!task) return
    // A task's stages are only what the backend's live stream reports: never demonstration data.
    const reported = feedbackFromLive(live.value[taskId], new Date().toISOString())
    if (reported) state.value = { ...state.value, tasks: state.value.tasks.map(t => t.id === taskId ? { ...t, feedback: reported } : t) }
  }

  /** Monitoring edit mode: shared by the month and day views, read-only on every visit and refresh. */
  // Task Monitoring is always editable: there is no read-only mode.
  const editMode = ref(true)
  function moveInMonitor(taskId: string, deltaSlots: number): Issue[] {
    const result = monitorShift(state.value, taskId, deltaSlots, today.value)
    commit(result.state)
    return result.issues
  }
  // Strategy: applied to the live data at once; the published monitoring plan keeps its own copy until Complete.
  const saveStrategy = (input: StrategyInput) => { state.value = applyStrategy(state.value, input) }
  /** The id the backend gave its single global configuration; sent back when saving. */
  const backendConfigId = useState<number | null>('backend:config-id', () => null)
  /**
   * Save the strategy. In backend mode it is validated here, saved by the backend, and applied only once the backend has
   * accepted it (what the backend returns is what we keep); a refusal leaves everything as it was.
   */
  async function saveStrategyAsync(input: StrategyInput): Promise<void> {
    const parsed = parseStrategy(input)
    if (!backend.enabled) { saveStrategy(input); return }
    const saved = await backend.call<BackendGlobalConfig>('POST', '/globalConfig', { body: strategyToBackend(parsed, backendConfigId.value ?? undefined) })
    backendConfigId.value = saved.id ?? backendConfigId.value
    const confirmed = strategyFromBackend(saved)
    saveStrategy({ ...confirmed })
  }
  /** Backend mode: read the shared data (satellites, strategy and tasks). Each part reports its own failure. */
  async function syncReferenceData(): Promise<string[]> {
    const failures: string[] = []
    try { await refreshSatellites() } catch (error) { failures.push(`Satellites: ${error instanceof Error ? error.message : 'could not be loaded'}`) }
    try {
      const config = await backend.call<BackendGlobalConfig>('GET', '/globalConfig')
      backendConfigId.value = config.id ?? null
      saveStrategy({ ...strategyFromBackend(config) })
    } catch (error) { failures.push(`Strategy: ${error instanceof Error ? error.message : 'could not be loaded'}`) }
    try { await loadTasks() } catch (error) { failures.push(`Tasks: ${error instanceof Error ? error.message : 'could not be loaded'}`) }
    try { failures.push(...await loadPositions()) } catch (error) { failures.push(`Positions: ${error instanceof Error ? error.message : 'could not be loaded'}`) }
    return failures
  }
  const previewStrategy = (input: StrategyInput) => strategyImpact(state.value, input)
  const saveMilestone = (taskId: string, date: string | null) => { state.value = setMilestone(state.value, taskId, date) }

  // Free placement of blocks (presentation only: these never change a schedule).
  /**
   * Send a block position to the backend in the background. A position is presentation, so the app keeps it either way:
   * a failed save is reported (at most once every ten seconds) and not retried.
   */
  function pushPosition(body: BackendPosition) {
    if (!backend.enabled) return
    const key = `${body.taskId}|${body.moduleType}`
    const run = () => backend.call('POST', '/task/position/save', { body })
    const sent = (positionQueues.get(key) ?? Promise.resolve()).catch(() => undefined).then(run)
    positionQueues.set(key, sent)
    sent.catch((error) => {
      if (Date.now() - lastPositionWarning < 10_000) return
      lastPositionWarning = Date.now()
      toast.add({ title: t('A block position was not saved to the backend'), description: error instanceof Error ? t(error.message) : undefined, color: 'warning' })
    }).finally(() => { if (positionQueues.get(key) === sent) positionQueues.delete(key) })
  }
  // Free placement of blocks (presentation only: these never change a schedule). With the backend they are also saved there.
  const setBoardPos = (taskId: string, position: BoardPosition | null) => {
    const had = taskId in state.value.layout.board
    state.value = setBoardPosition(state.value, taskId, position)
    if (position || had) pushPosition(boardPositionToBackend(taskId, position)) // clearing something never saved sends nothing
  }
  const setMonitorPos = (cardKey: string, y: number | null, dayFrac?: number, push = true) => {
    state.value = setMonitorPosition(state.value, cardKey, y, dayFrac)
    // The backend keeps one monitor height per task, so only month-view cards (`<task>:<date>`) are sent.
    if (push && y !== null && /^[^:]+:\d{4}-\d{2}-\d{2}$/.test(cardKey)) pushPosition(monitorPositionToBackend(cardKey.split(':')[0]!, y))
  }
  const setChartZoomWidth = (chart: string, width: number | null) => { state.value = setChartWidth(state.value, chart, width) }
  const patchColumns = (chart: string, patch: Record<string, number | null>) => { state.value = setColumnScales(state.value, chart, patch) }

  /**
   * Drop a task from the task tree onto a satellite row (see placeFromTree): a new copy. With the backend it is created there
   * (which chooses its id) and then given its date. Nothing is added if the backend refuses to create it; if it creates it but
   * refuses the date, the new task is kept without one and the refusal is thrown.
   */
  async function placeTreeTask(taskId: string, satelliteId: string, date: string, slotInDay: number | null): Promise<Placement> {
    const result = placeFromTree(state.value, taskId, satelliteId, date, slotInDay, today.value)
    if (!backend.enabled) { state.value = result.state; return result }
    const draft = result.task
    const saved = await backend.call<BackendTask>('POST', '/task/save', { body: { satId: draft.satelliteId, name: draft.name, startDate: null, duration: draft.plannedHours, predecessorTaskIds: draft.predecessors, ...(draft.testItemId ? { testItemId: draft.testItemId } : {}) } })
    const created = taskFromBackend(saved, state.value.strategy)
    try {
      await sendSchedule(created.id, date)
    } catch (error) {
      state.value = { ...state.value, tasks: [...state.value.tasks, created] }
      throw error
    }
    const placed: TestTask = { ...draft, id: created.id, monitorLineId: `place:${today.value}:${created.id}` }
    state.value = syncToPlan({ ...state.value, tasks: [...state.value.tasks, placed] }, [placed.id])
    return { state: state.value, task: placed, issues: result.issues.map(i => ({ ...i, taskIds: i.taskIds.map(x => x === draft.id ? placed.id : x) })) }
  }
  function moveSelectionToToday(taskIds: string[]) { commit(moveToToday(state.value, taskIds, today.value)) }

  /** Select a task and open its satellite on the planning page. */
  function locateTask(taskId: string) {
    const task = state.value.tasks.find(t => t.id === taskId)
    if (!task) return
    selectedTaskId.value = task.id
    expandedSatelliteId.value = task.satelliteId
    return navigateTo('/satellites')
  }

  return {
    saveStrategy, saveStrategyAsync, syncReferenceData, previewStrategy, saveMilestone, setBoardPos, setMonitorPos, setChartZoomWidth, patchColumns,
    editMode, moveInMonitor, moveSelectionToToday, placeTreeTask,
    locateTask, lines, controls, runTask, refreshFeedback,
    shift, resize, place, setSchedule, setRun, setOvertime, publish, issues, placeable, calendar: DEMO_CALENDAR,
    live, applyLive, state, satellites, tasksOf, today, expandedSatelliteId, selectedTaskId, selectedDay, selectedTask, refreshing, draggingTaskId,
    addTask, refreshSatellites, toggleExpanded, saveRelations, saveTiming, saveLinkInterval, saveDuration, syncBoard, checkBoardSave, saveBoard, times, requestDate, moveToDate, arrange, deleteTask, deleteTaskDay, loadTasks, loadSpecTree
  }
}
