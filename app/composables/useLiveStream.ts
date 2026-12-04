import { correctLive, diffLive, parseLive } from '~/utils/planning/live'
import { dateOf, dayOfSlot, plantMinuteNow } from '~/utils/planning/time'
import { executionStatusFromBackend } from '~/utils/backend/mapping'
import type { LogLine } from '~/utils/planning/live'

/**
 * The backend's live task status stream (GET /task/monitor, backend mode only, browser only). Every snapshot updates the task
 * statuses and the stages, and what changed goes into the real-time log. Started once, by the layout, so it runs on every page.
 */
export function useLiveStream() {
  const connected = useState('monitor:connected', () => false)
  const { state, live, applyLive, loadTasks, times, today } = usePlanning()
  /** When the last snapshot arrived (shown on the Live indicator). */
  const lastUpdate = useState<number | null>('monitor:last-update', () => null)
  const { add } = useRealtimeLog()
  const { t } = useLocale()
  const backendOn = !!useRuntimeConfig().public.backendEnabled
  let source: EventSource | null = null

  const taskOf = (id: string) => {
    const task = state.value.tasks.find(x => x.id === id)
    return { id, name: task?.name ?? id, satellite: state.value.satellites.find(s => s.id === task?.satelliteId)?.name ?? '' }
  }
  const set = (value: boolean) => {
    if (connected.value === value) return
    connected.value = value
    add(value ? 'success' : 'warning', t(value ? 'Connected to the live status stream' : 'Lost the live status stream; trying again'))
  }
  const MESSAGE: Record<LogLine['kind'], string> = {
    'started': 'Started', 'resumed': 'Resumed', 'paused': 'Paused', 'completed': 'Completed',
    'step-started': '{step}', 'step-done': '{step} · done', 'step-failed': '{step} · failed'
  }
  function write(line: LogLine) {
    const known = state.value.tasks.find(x => x.id === line.task.id)
    const text = t(MESSAGE[line.kind], { step: line.step ?? '' }) + (line.result ? ` · ${line.result}` : '')
    add(line.level, text, { at: line.at, satellite: line.task.satellite, task: line.task.name, status: executionStatusFromBackend(line.state) ?? known?.status })
  }

  // One stream per satellite that has tasks (GET /task/monitor?satId=<id>), opened when the satellite gets its first task. A stream the
  // backend refuses (for example a satellite with no model server) is closed and tried again after a while.
  const sources = new Map<string, EventSource>()
  const open = new Set<string>()
  const retry = new Map<string, ReturnType<typeof setTimeout>>()
  const RETRY_MS = 30_000
  const update = () => set(open.size > 0)

  // When each task last had a step finish: the backend's state is corrected from it (see correctLive).
  const lastProgress = new Map<string, number>()
  // A task the backend reports that this page has not loaded (created or started elsewhere) makes the page read the task list
  // again, at most every RELOAD_MS, so it shows without a refresh.
  const RELOAD_MS = 15_000
  let lastReload = 0
  function handle(raw: ReturnType<typeof parseLive>) {
    if (!Object.keys(raw).length) return
    const next = correctLive(raw, live.value, lastProgress, Date.now())
    diffLive(live.value, next, taskOf).forEach(write)
    applyLive(next)
    const known = new Set(state.value.tasks.map(task => task.id))
    if (Object.keys(raw).some(id => !known.has(id)) && Date.now() - lastReload > RELOAD_MS) {
      lastReload = Date.now()
      loadTasks().catch(() => { /* the next unknown task tries again */ })
    }
  }

  // The backend sends a snapshot about every half second. A stream that has said nothing for SILENCE_MS is assumed dead (a
  // connection can stop delivering without closing) and is opened again. One the browser gave up on (closed after an error it
  // does not retry, for example a non-200 answer while the server restarts) is replaced too: before, it stayed dead until a refresh.
  const SILENCE_MS = 20_000
  const REOPEN_MS = 5_000
  const lastMessage = new Map<string, number>()
  /** Satellites whose silence is already in the log (said once, until a message arrives again). */
  const warned = new Set<string>()
  function drop(satId: string) {
    sources.get(satId)?.close()
    sources.delete(satId)
    open.delete(satId)
    update()
  }
  function reopenLater(satId: string, ms: number) {
    if (retry.has(satId)) return
    retry.set(satId, setTimeout(() => { retry.delete(satId); connect(satId) }, ms))
  }
  function connect(satId: string) {
    if (sources.has(satId)) return
    const source = new EventSource(`/backend-stream/task/monitor?satId=${encodeURIComponent(satId)}`)
    sources.set(satId, source)
    lastMessage.set(satId, Date.now())
    source.onopen = () => { lastMessage.set(satId, Date.now()); open.add(satId); update() }
    source.onmessage = (message) => {
      lastMessage.set(satId, Date.now())
      warned.delete(satId)
      open.add(satId)
      update()
      const raw = parseLive(String(message.data))
      if (Object.keys(raw).length) { snapshotIds.set(satId, new Set(Object.keys(raw))); lastUpdate.value = Date.now() }
      handle(raw)
    }
    source.onerror = () => {
      open.delete(satId)
      update()
      if (source.readyState === EventSource.CLOSED && sources.get(satId) === source) { drop(satId); reopenLater(satId, REOPEN_MS) }
    }
    source.addEventListener('backend-error', () => {
      if (sources.get(satId) !== source) return
      drop(satId)
      reopenLater(satId, RETRY_MS)
    })
  }
  // The backend decides which tasks a stream reports when the stream is opened: a task created or scheduled later is not in it, even
  // once it runs, and only a new stream (a page refresh, before) shows it. So a stream is opened again (at most every STALE_MS) when
  // its snapshot leaves out a task the page expects there (not finished, scheduled for today), and once at each task's start time.
  const STALE_MS = 30_000
  const snapshotIds = new Map<string, Set<string>>()
  const lastReopen = new Map<string, number>()
  const reopenedAtStart = new Set<string>()
  const FINISHED = new Set(['succeeded', 'ended', 'cancelled'])
  function reopen(satId: string) {
    lastReopen.set(satId, Date.now())
    snapshotIds.delete(satId)
    drop(satId)
    connect(satId)
  }
  function checkStale() {
    const now = Date.now()
    const minute = plantMinuteNow()
    const due = new Set<string>()
    for (const task of state.value.tasks) {
      if (FINISHED.has(task.status) || !sources.has(task.satelliteId)) continue
      // Its start time has just come (in the last two minutes): the backend starts it now.
      const start = times.value.get(task.id)?.start ?? (task.startSlot != null ? task.startSlot * 30 : null)
      if (start != null && minute >= start && minute - start <= 2 && !reopenedAtStart.has(task.id)) {
        reopenedAtStart.add(task.id)
        due.add(task.satelliteId)
        continue
      }
      // Scheduled for today but missing from the stream's latest snapshot.
      const seen = snapshotIds.get(task.satelliteId)
      const date = task.startSlot != null ? dateOf(dayOfSlot(task.startSlot)) : task.requestedDate
      if (seen && date === today.value && !seen.has(task.id) && now - (lastReopen.get(task.satelliteId) ?? 0) > STALE_MS) due.add(task.satelliteId)
    }
    due.forEach(reopen)
  }

  let watchdog: ReturnType<typeof setInterval> | undefined
  function checkSilence() {
    checkStale()
    const now = Date.now()
    for (const satId of [...sources.keys()]) {
      if (now - (lastMessage.get(satId) ?? now) > SILENCE_MS) {
        if (!warned.has(satId)) add('warning', t('No live status for {s} s; reconnecting', { s: Math.round(SILENCE_MS / 1000) }), { satellite: state.value.satellites.find(x => x.id === satId)?.name ?? satId })
        warned.add(satId)
        drop(satId)
        connect(satId)
      }
    }
  }

  const satelliteIds = computed(() => [...new Set(state.value.tasks.map(task => task.satelliteId))].sort().join('|'))
  onMounted(() => {
    if (!backendOn || typeof EventSource === 'undefined') return
    watch(satelliteIds, (ids) => { for (const id of ids ? ids.split('|') : []) connect(id) }, { immediate: true })
    watchdog = setInterval(checkSilence, 5_000)
  })
  onBeforeUnmount(() => {
    sources.forEach(source => source.close())
    retry.forEach(clearTimeout)
    clearInterval(watchdog)
  })
  return { connected }
}
