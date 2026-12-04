/**
 * Finding a satellite among many: a name search, the "frequently used" satellites (kept on this device) and the ones among them that
 * are switched on as a filter. Shared by Satellite Tasks and the Task Monitoring month view.
 */
export function useSatelliteFilter() {
  const cookie = useCookie<string[]>('favourite-satellites', { default: () => [], maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const current = (): string[] => Array.isArray(cookie.value) ? cookie.value : []
  const favourites = computed<string[]>(current)
  const query = useState('satellite-filter:query', () => '')
  const picked = useState<string[]>('satellite-filter:picked', () => [])

  const isFavourite = (id: string) => current().includes(id)
  const removeFavourite = (id: string) => {
    cookie.value = current().filter(x => x !== id)
    picked.value = picked.value.filter(x => x !== id)
  }
  const toggleFavourite = (id: string) => { if (isFavourite(id)) removeFavourite(id); else cookie.value = [...current(), id] }
  const togglePicked = (id: string) => { picked.value = picked.value.includes(id) ? picked.value.filter(x => x !== id) : [...picked.value, id] }
  const clear = () => { query.value = ''; picked.value = [] }
  const active = computed(() => !!query.value.trim() || picked.value.length > 0)

  const text = () => query.value.trim().toLowerCase()
  const picks = (satellite: { id: string }) => !picked.value.length || picked.value.includes(satellite.id)
  /** A satellite is shown when it is among the picked ones (if any) and the search text is in its name or in the name of one of its tasks. */
  const matches = (satellite: { id: string, name: string }, tasks: ReadonlyArray<{ name: string }> = []): boolean => {
    const q = text()
    return picks(satellite) && (!q || satellite.name.toLowerCase().includes(q) || tasks.some(t => t.name.toLowerCase().includes(q)))
  }
  /** A task is shown when its satellite is shown and the search text is in the satellite's name (then all its tasks show) or in the task's name. */
  const matchesTask = (satellite: { id: string, name: string }, task: { name: string }): boolean => {
    const q = text()
    return picks(satellite) && (!q || satellite.name.toLowerCase().includes(q) || task.name.toLowerCase().includes(q))
  }
  return { favourites, query, picked, active, isFavourite, toggleFavourite, removeFavourite, togglePicked, clear, matches, matchesTask }
}
