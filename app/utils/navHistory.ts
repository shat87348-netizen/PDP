/**
 * Navigation history for the header "Back" button. It records page visits only: schedule and task edits never add
 * entries, and going back never undoes them. Each entry also remembers the page context (expanded satellite, selected
 * task, workbench zoom, monitor view/date) so a page looks the way it did when you left it.
 */
export type WorkbenchScale = 'day' | 'hour' | 'half'
export type MonitorView = 'month' | 'day'

export interface NavContext {
  expandedSatelliteId?: string | null
  selectedTaskId?: string | null
  workbenchScale?: WorkbenchScale
  monitorView?: MonitorView
  monitorDate?: string
}

export interface NavEntry {
  path: string
  query: Record<string, string>
  context: NavContext
}

export const MAX_HISTORY = 50
export const HOME = '/'

const PAGES: Record<string, string> = {
  '/': 'Overview',
  '/satellites': 'Satellite Tasks',
  '/workbench': 'Manual Adjustment Workbench',
  '/monitor': 'Task Monitoring',
  '/equipment': 'Equipment'
}
export const isKnownPath = (path: string): boolean => path in PAGES
export const pageLabel = (path: string): string => PAGES[path] ?? 'Overview'

export const normalizeQuery = (query: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(query)) {
    const first = Array.isArray(value) ? value[0] : value
    if (typeof first === 'string') out[key] = first
  }
  return out
}

const entry = (path: string, query: Record<string, string> = {}): NavEntry => ({ path, query, context: {} })

/**
 * Record arriving on a page. The same page again (including a query-only change such as picking another workbench date)
 * only refreshes the top entry; a different page is pushed. Unknown pages are not recorded. The oldest entries are
 * dropped beyond MAX_HISTORY.
 */
export function visit(stack: NavEntry[], path: string, query: Record<string, string> = {}): NavEntry[] {
  if (!isKnownPath(path)) return stack
  const top = stack[stack.length - 1]
  if (top?.path === path) return [...stack.slice(0, -1), { ...top, query }]
  return [...stack, entry(path, query)].slice(-MAX_HISTORY)
}

export interface BackResult {
  stack: NavEntry[]
  target: NavEntry
}

/**
 * The previous page, or Overview when there is no history. Null on Overview with nothing before it (the button is disabled).
 */
export function back(stack: NavEntry[], currentPath: string): BackResult | null {
  if (stack.length >= 2) return { stack: stack.slice(0, -1), target: stack[stack.length - 2]! }
  if (currentPath !== HOME) {
    const home = entry(HOME)
    return { stack: [home], target: home }
  }
  return null
}

export const canGoBack = (stack: NavEntry[], currentPath: string): boolean => back(stack, currentPath) !== null

/** Which context fields belong to a page. */
const FIELDS: Record<string, Array<keyof NavContext>> = {
  '/satellites': ['expandedSatelliteId', 'selectedTaskId'],
  '/workbench': ['workbenchScale'],
  '/monitor': ['monitorView', 'monitorDate']
}

/** Context of the live UI for the given page, limited to the fields that page uses. */
export function contextFor(path: string, live: NavContext): NavContext {
  const out: NavContext = {}
  for (const key of FIELDS[path] ?? []) (out as Record<string, unknown>)[key] = live[key]
  return out
}

/** Writes `live` into the top entry's context when it is the given page. */
export function updateContext(stack: NavEntry[], path: string, live: NavContext): NavEntry[] {
  const top = stack[stack.length - 1]
  if (!top || top.path !== path || !FIELDS[path]) return stack
  const next = contextFor(path, live)
  return JSON.stringify(next) === JSON.stringify(top.context) ? stack : [...stack.slice(0, -1), { ...top, context: next }]
}

export interface KnownData {
  satelliteIds: ReadonlySet<string>
  taskIds: ReadonlySet<string>
}
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

/** Keeps only the parts of a saved context that still make sense (a task may have been removed, data may be corrupt). */
export function restorableContext(context: NavContext, path: string, known: KnownData): NavContext {
  const out: NavContext = {}
  for (const key of FIELDS[path] ?? []) {
    const value = context[key]
    if (key === 'expandedSatelliteId' && (value === null || (typeof value === 'string' && known.satelliteIds.has(value)))) out[key] = value as string | null
    else if (key === 'selectedTaskId' && (value === null || (typeof value === 'string' && known.taskIds.has(value)))) out[key] = value as string | null
    else if (key === 'workbenchScale' && (value === 'day' || value === 'hour' || value === 'half')) out[key] = value
    else if (key === 'monitorView' && (value === 'month' || value === 'day')) out[key] = value
    else if (key === 'monitorDate' && isDate(value)) out[key] = value
  }
  return out
}

/** Reads a saved history defensively: anything malformed is dropped. */
export function parseStack(raw: unknown): NavEntry[] {
  if (!Array.isArray(raw)) return []
  const out: NavEntry[] = []
  for (const item of raw) {
    const candidate = item as { path?: unknown, query?: unknown, context?: unknown } | null
    if (!candidate || typeof candidate.path !== 'string' || !isKnownPath(candidate.path)) continue
    const query = candidate.query && typeof candidate.query === 'object' ? normalizeQuery(candidate.query as Record<string, unknown>) : {}
    const context = candidate.context && typeof candidate.context === 'object' ? candidate.context as NavContext : {}
    if (out[out.length - 1]?.path === candidate.path) out[out.length - 1] = { path: candidate.path, query, context }
    else out.push({ path: candidate.path, query, context })
  }
  return out.slice(-MAX_HISTORY)
}
