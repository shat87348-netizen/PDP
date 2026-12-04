// In backend mode every page except /login needs a signed-in user. Server side we can only see whether the session cookie
// exists; in the browser the session is confirmed with the backend once and then remembered.
export default defineNuxtRouteMiddleware(async (to) => {
  const { backendEnabled, backendDevAuth } = useRuntimeConfig().public
  if (!backendEnabled || backendDevAuth || to.path === '/login') return // with the development token there is no sign-in
  const redirect = to.fullPath === '/' ? {} : { redirect: to.fullPath }
  if (import.meta.server) {
    if (!useCookie('backend-token').value) return navigateTo({ path: '/login', query: redirect })
    return
  }
  const session = useSession()
  if (!session.checked.value) await session.refresh()
  if (!session.user.value) return navigateTo({ path: '/login', query: redirect })
})
