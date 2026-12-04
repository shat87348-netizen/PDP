// Backend mode: once someone is signed in, read the shared reference data (satellites and strategy) from the backend,
// once per session. It runs again after signing out and in as someone else.
export default defineNuxtPlugin(() => {
  if (!useRuntimeConfig().public.backendEnabled) return
  const session = useSession()
  const { user } = session
  if (useRuntimeConfig().public.backendDevAuth) void session.refresh() // the development token: signed in from the start
  const { syncReferenceData } = usePlanning()
  const toast = useToast()
  const { t } = useLocale()
  let syncedFor: number | null = null
  const router = useRouter()

  // A session that ends while a page is open (the backend answers 401) goes to the sign-in page at once, not on the next click.
  watch(() => user.value?.id ?? null, (id, before) => {
    const route = router.currentRoute.value
    if (id !== null || before == null || route.path === '/login') return
    void router.push({ path: '/login', query: route.fullPath === '/' ? {} : { redirect: route.fullPath } })
  })

  watch(() => user.value?.id ?? null, async (id) => {
    if (id === null) { syncedFor = null; return }
    if (syncedFor === id) return
    syncedFor = id
    const failures = await syncReferenceData()
    if (failures.length) toast.add({ title: t('Some data could not be loaded from the backend'), description: failures.map(f => t(f)).join(' · '), color: 'warning' })
  }, { immediate: true })
})
