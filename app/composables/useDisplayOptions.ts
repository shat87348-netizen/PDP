/** Display choices kept on this device (a cookie each). */
export function useDisplayOptions() {
  const cookie = useCookie<boolean>('show-day-links', { default: () => true, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  /** Dotted lines that join the daily blocks of one task in the month views. */
  const showDayLinks = computed<boolean>({
    get: () => cookie.value !== false,
    set: (value) => { cookie.value = value }
  })
  return { showDayLinks }
}
