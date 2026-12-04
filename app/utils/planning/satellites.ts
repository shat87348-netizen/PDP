import type { PlanningState, Satellite } from '../../types/planning.ts'
import { PlanningError } from './errors.ts'

export const DEMO_SATELLITES: readonly Satellite[] = Object.freeze([
  { id: 'sat-a', code: 'A', name: 'Satellite A' },
  { id: 'sat-b', code: 'B', name: 'Satellite B' },
  { id: 'sat-c', code: 'C', name: 'Satellite C' }
])

/** Validates an untrusted catalog payload. Throws on anything unusable (never returns an empty catalog). */
export function parseSatelliteCatalog(payload: unknown): Satellite[] {
  const list = Array.isArray(payload)
    ? payload
    : (payload as { data?: unknown, satellites?: unknown } | null)?.data
      ?? (payload as { satellites?: unknown } | null)?.satellites
  if (!Array.isArray(list) || !list.length) throw new PlanningError('The satellite service returned no satellites')
  const items = list.map(item => ({
    id: String(item?.id ?? '').trim(),
    code: String(item?.code ?? '').trim(),
    name: String(item?.name ?? '').trim()
  }))
  if (items.some(item => !item.id || !item.code || !item.name)) throw new PlanningError('A satellite is missing its ID, code or name')
  for (const key of ['id', 'code', 'name'] as const) {
    if (new Set(items.map(item => item[key])).size !== items.length) throw new PlanningError(`The satellite service returned duplicate satellite ${key}s`)
  }
  return items
}

/** Updates by ID and keeps catalog entries still referenced by existing tasks. */
export function applySatelliteCatalog(state: PlanningState, incoming: Satellite[]): PlanningState {
  const kept = state.satellites.filter(old =>
    !incoming.some(item => item.id === old.id) && state.tasks.some(task => task.satelliteId === old.id))
  return { ...state, satellites: [...incoming, ...kept] }
}
