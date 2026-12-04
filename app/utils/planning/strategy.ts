import type { Strategy } from '../../types/planning.ts'

export const SLOT_MINUTES = 30
export const SLOTS_PER_HOUR = 60 / SLOT_MINUTES

export const DEFAULT_STRATEGY: Readonly<Strategy> = Object.freeze({
  nodeOverdueDays: 3,
  taskBufferDays: 1,
  skipHolidays: true,
  workStart: '09:00',
  workEnd: '18:00',
  taskIntervalMinutes: 15
})

/** "HH:mm" on a 30-minute boundary -> slot index within a day, or null if invalid. */
export function parseTimeToSlot(value: unknown): number | null {
  const match = String(value ?? '').match(/^([01]\d|2[0-3]):(00|30)$/)
  return match ? Number(match[1]) * SLOTS_PER_HOUR + Number(match[2]) / SLOT_MINUTES : null
}

/** Planned whole hours -> working slots (30 minutes each): a task's duration is measured in hours, not days. */
export const hoursToSlots = (hours: number): number => hours * SLOTS_PER_HOUR

export const slotsToHours = (slots: number): number => slots / SLOTS_PER_HOUR
