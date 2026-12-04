import { shortId } from './ids.ts'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * People read names, not IDs. Messages are built from IDs (`A-1`, or a UUID such as `d34156c1-9178-...`), so every task ID in a
 * finished sentence is swapped for the task's name (a UUID's first 8 characters count as the ID too). A task without a name keeps
 * its ID. The pattern is built once per task list.
 */
const cache = new WeakMap<object, { pattern: RegExp | null, names: Map<string, string> }>()

export function namedTasks(tasks: ReadonlyArray<{ id: string, name: string }>) {
  const hit = cache.get(tasks)
  if (hit) return hit
  const names = new Map<string, string>()
  for (const task of tasks) {
    if (!task.name) continue
    names.set(task.id, task.name)
    const short = shortId(task.id)
    if (short !== task.id && !names.has(short)) names.set(short, task.name)
  }
  const keys = [...names.keys()].sort((a, b) => b.length - a.length)
  const built = { pattern: keys.length ? new RegExp(`(?<![\\w-])(?:${keys.map(escape).join('|')})(?![\\w-])`, 'g') : null, names }
  cache.set(tasks, built)
  return built
}

export const nameTasksIn = (text: string, tasks: ReadonlyArray<{ id: string, name: string }>): string => {
  const { pattern, names } = namedTasks(tasks)
  return pattern ? text.replace(pattern, id => names.get(id) ?? id) : text
}

/** The name of a task by its ID (the ID itself when there is no such task). */
export const taskNameOf = (tasks: ReadonlyArray<{ id: string, name: string }>, id: string): string => namedTasks(tasks).names.get(id) ?? id
