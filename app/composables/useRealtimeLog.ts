import type { TaskStatus } from '~/types/planning'

export interface LogEntry {
  id: number
  /** When it happened, written for the log ("2026-11-19 23:45:22"). */
  at: string
  level: 'info' | 'success' | 'warning' | 'error'
  text: string
  /** Set on a line about a task: the satellite and task names and the task's status then. */
  satellite?: string
  task?: string
  status?: TaskStatus
}

const KEEP = 500
const two = (n: number) => String(n).padStart(2, '0')
export const nowText = (date = new Date()): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`

/** The real-time log shown at the bottom of every page: newest last, the latest 500 kept (in memory; gone after a reload). */
export function useRealtimeLog() {
  const entries = useState<LogEntry[]>('rtlog:entries', () => [])
  const open = useState('rtlog:open', () => true)
  const seq = useState('rtlog:seq', () => 0)
  const add = (level: LogEntry['level'], text: string, extra: Partial<Pick<LogEntry, 'at' | 'satellite' | 'task' | 'status'>> = {}) => {
    entries.value = [...entries.value.slice(-(KEEP - 1)), { id: ++seq.value, at: extra.at ?? nowText(), level, text, ...extra }]
  }
  const clear = () => { entries.value = [] }
  return { entries, open, add, clear }
}
