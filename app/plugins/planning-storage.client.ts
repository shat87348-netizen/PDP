import { isPlanningState, STORAGE_KEY, upgradeState } from '~/utils/planning/initial'

// Restores planning data after hydration and saves every change. Storage errors never break the app.
export default defineNuxtPlugin((nuxtApp) => {
  const { state } = usePlanning()
  nuxtApp.hook('app:suspense:resolve', () => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
      if (isPlanningState(saved)) state.value = upgradeState(saved)
    } catch { /* ignore corrupt data */ }
    watch(state, (value) => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)) } catch { /* quota or private mode */ }
    }, { deep: true })
  })
})
