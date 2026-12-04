import { normalizeQuery, parseStack, updateContext, visit } from '~/utils/navHistory'

const KEY = 'task-planning:nav:v1'

// Keeps the visit history (max 50) in local storage so Back still works after a refresh, and records each page visit.
export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  const nav = useNavHistory()
  let started = false

  nuxtApp.hook('app:suspense:resolve', () => {
    if (started) return
    started = true
    try { nav.stack.value = parseStack(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { nav.stack.value = [] }

    const record = (path: string, query: Record<string, unknown>) => {
      nav.stack.value = updateContext(visit(nav.stack.value, path, normalizeQuery(query)), path, nav.live.value)
    }
    const current = router.currentRoute.value
    record(current.path, current.query)
    // After a refresh the page opens as it was left.
    const top = nav.stack.value[nav.stack.value.length - 1]
    if (top && top.path === current.path) nav.restore(top)

    router.afterEach(to => record(to.path, to.query))
    watch(nav.live, live => { nav.stack.value = updateContext(nav.stack.value, router.currentRoute.value.path, live) }, { deep: true })
    watch(nav.stack, (value) => {
      try { localStorage.setItem(KEY, JSON.stringify(value)) } catch { /* storage unavailable: history lasts for this session */ }
    }, { deep: true, immediate: true })
  })
})
