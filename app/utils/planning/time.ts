import { PlanningError } from './errors.ts'

/**
 * Plant-local time model. Everything is expressed in the plant time zone (default Asia/Singapore, no DST),
 * so a "slot" is a 30-minute step counted from 1970-01-01 00:00 plant time and a "day" is a whole-day index.
 */
export const SLOTS_PER_DAY = 48
export const PLANT_TIME_ZONE = 'Asia/Singapore'
const MS_PER_DAY = 86_400_000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isValidDate(value: unknown): value is string {
  const match = typeof value === 'string' ? DATE_RE.exec(value) : null
  if (!match) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

export function dayIndex(date: string): number {
  if (!isValidDate(date)) throw new PlanningError(`Invalid date: ${date}`)
  return Math.round(Date.parse(`${date}T00:00:00Z`) / MS_PER_DAY)
}

export const dateOf = (day: number): string => new Date(day * MS_PER_DAY).toISOString().slice(0, 10)
export const dayOfSlot = (slot: number): number => Math.floor(slot / SLOTS_PER_DAY)
export const slotInDay = (slot: number): number => slot - dayOfSlot(slot) * SLOTS_PER_DAY
export const addDays = (date: string, days: number): string => dateOf(dayIndex(date) + days)
export const weekdayOf = (day: number): number => new Date(day * MS_PER_DAY).getUTCDay()
export const isWeekend = (day: number): boolean => [0, 6].includes(weekdayOf(day))

/** Today's date in the plant time zone. */
export function todayDate(now = new Date(), timeZone = PLANT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** The current plant-local time as minutes since 1970-01-01 00:00 plant time (the unit of planning/timing.ts). */
export function plantMinuteNow(now = new Date(), timeZone = PLANT_TIME_ZONE): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(p => [p.type, p.value]))
  return Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) / 60_000)
}

export function formatSlot(slot: number | null): string {
  if (slot == null) return 'Not scheduled'
  const within = slotInDay(slot)
  const hh = String(Math.floor(within / 2)).padStart(2, '0')
  const mm = within % 2 ? '30' : '00'
  return `${dateOf(dayOfSlot(slot))} ${hh}:${mm}`
}

export const monthStart = (date: string): string => `${date.slice(0, 7)}-01`

export function addMonths(date: string, months: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let day = dayIndex(from); day <= dayIndex(to); day++) out.push(dateOf(day))
  return out
}

export const monthRange = (anchor: string): { start: string, end: string } =>
  ({ start: monthStart(anchor), end: addDays(addMonths(anchor, 1), -1) })

/** `weeks` whole Monday-based weeks containing `anchor`. */
export function weekRange(anchor: string, weeks: number): { start: string, end: string } {
  const day = dayIndex(anchor)
  const start = day - ((weekdayOf(day) + 6) % 7)
  return { start: dateOf(start), end: dateOf(start + weeks * 7 - 1) }
}

/** Slot <-> `<input type="datetime-local">` value ("YYYY-MM-DDTHH:mm"). Minutes must be 00 or 30. */
export const slotToInput = (slot: number): string => formatSlot(slot).replace(' ', 'T')

export function inputToSlot(value: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match || !isValidDate(match[1])) throw new PlanningError('Enter a complete start date and time')
  const hours = Number(match[2])
  const minutes = Number(match[3])
  if (hours > 23 || (minutes !== 0 && minutes !== 30)) throw new PlanningError('Start times use 30-minute steps')
  return dayIndex(match[1]) * SLOTS_PER_DAY + hours * 2 + minutes / 30
}
