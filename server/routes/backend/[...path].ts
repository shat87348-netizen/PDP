import { BACKEND_TOKEN_COOKIE, buildBackendUrl, describeUpstreamFailure, isAllowedBackendCall } from '../../utils/backendProxy.ts'
import { directRequest } from '../../utils/directRequest.ts'

// Server-side proxy to the real backend (NUXT_BACKEND_URL, for example http://10.0.0.3:8050). The browser only ever talks to
// this app. The login token is kept in an httpOnly cookie and sent to the backend in the `token` header, so scripts in the
// page can never read it. With no backend URL configured the proxy answers 503 and the app keeps using its simulation.
export default defineEventHandler(async (event) => {
  const { backendUrl, backendDevToken, backendTimeoutMs } = useRuntimeConfig()
  const fail = (status: number, code: string, message: string) => {
    setResponseStatus(event, status)
    return { error: { code, message } }
  }
  if (!backendUrl) return fail(503, 'BACKEND_NOT_CONFIGURED', 'No backend is configured (set NUXT_BACKEND_URL)')
  const path = `/${getRouterParam(event, 'path') ?? ''}`
  const method = event.method.toUpperCase()
  if (!isAllowedBackendCall(method, path)) return fail(404, 'NOT_FOUND', `${method} ${path} is not a backend call this app makes`)

  // Development: a fixed token from NUXT_BACKEND_DEV_TOKEN replaces the signed-in user's token (there is no sign-in then).
  const token = backendDevToken || getCookie(event, BACKEND_TOKEN_COOKIE)
  const body = ['POST', 'PUT'].includes(method) ? await readBody(event).catch(() => undefined) : undefined
  // Node's own http client on purpose: it connects straight to the backend host. (`fetch`/`$fetch` under Nitro route through a
  // machine-wide HTTP_PROXY, which is usually a local tool that cannot reach an internal address.)
  const url = new URL(buildBackendUrl(backendUrl, path))
  for (const [key, value] of Object.entries(getQuery(event))) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined && item !== null) url.searchParams.append(key, String(item))
  }
  const started = Date.now()
  try {
    const response = await directRequest(url, {
      method, timeoutMs: Number(backendTimeoutMs) || 30_000,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    let payload: unknown = null
    try { payload = response.text ? JSON.parse(response.text) : null } catch { payload = null }
    if (path === '/auth/login' && response.status >= 200 && response.status < 300) {
      const issued = (payload as { data?: unknown } | null)?.data
      if (typeof issued === 'string' && issued) {
        setCookie(event, BACKEND_TOKEN_COOKIE, issued, { httpOnly: true, sameSite: 'lax', secure: getRequestProtocol(event) === 'https', path: '/', maxAge: 60 * 60 * 12 })
        payload = { ...(payload as object), data: '' } // the token itself is never sent to the page
      }
    }
    if (path === '/auth/logout') deleteCookie(event, BACKEND_TOKEN_COOKIE, { path: '/' })
    setResponseStatus(event, response.status)
    if (import.meta.dev) {
      // Debugging aid, development only. One line per call in the terminal running the dev server, for example
      //   [backend] GET http://10.0.0.2:8050/task/list -> 200 (45 ms, 4046 bytes)
      // and with NUXT_BACKEND_DEBUG=1 also the request and response bodies (cut short; a sign-in password is never printed; the token never is).
      console.info(`[backend] ${method} ${url.toString()} -> ${response.status} (${Date.now() - started} ms, ${response.text.length} bytes)`)
      if (process.env.NUXT_BACKEND_DEBUG) {
        const cut = (text: string) => text.length > 1500 ? `${text.slice(0, 1500)}… (${text.length - 1500} more characters)` : text
        if (body !== undefined) console.info(`[backend]   request:  ${path === '/auth/login' ? '(sign-in details hidden)' : cut(JSON.stringify(body))}`)
        // The sign-in answer carries the token, and /auth/currentUser sends the user's plaintext password and token: never printed.
        console.info(`[backend]   response: ${path === '/auth/login' || path === '/auth/currentUser' ? '(hidden)' : cut(response.text) || '(empty body)'}`)
      }
      // The same facts as headers, shown in the browser's Network tab (Headers, Response headers).
      setResponseHeader(event, 'x-upstream-url', url.toString())
      setResponseHeader(event, 'x-upstream-status', String(response.status))
      setResponseHeader(event, 'x-upstream-ms', String(Date.now() - started))
    }
    // A success with no body at all (the real specification tree answered HTTP 202 this way) is passed on as "accepted", so the
    // page can tell it from a broken response.
    if (payload === null && response.status >= 200 && response.status < 300) return { accepted: true, status: response.status }
    return payload ?? { error: { code: response.status === 401 ? 'UNAUTHENTICATED' : 'EMPTY_RESPONSE', message: response.status === 401 ? 'Sign in first' : 'The backend sent an empty or non-JSON response' } }
  } catch (error) {
    console.error(`[backend proxy] ${method} ${url.toString()} failed:`, (error as { code?: string })?.code ?? '', error instanceof Error ? error.message : error) // never the request body or headers
    return fail(502, 'BACKEND_UNREACHABLE', describeUpstreamFailure(error, url.host, import.meta.dev))
  }
})
