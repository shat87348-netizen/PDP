import { BackendError, emptySuccess, unwrap } from '~/utils/backend/mapping'

export interface SessionUser { id: number, userName: string, nickName: string, roleCode: string, commander: boolean }

/**
 * Calls the backend through the app's own server (`/backend/**`): the browser never sees the backend's address or the login
 * token (except in the debugging "direct" mode, see `NUXT_BACKEND_DIRECT`). Answers are unwrapped from `{ data, code, msg }`; any refusal becomes a BackendError with a message fit for a user.
 */
export function useBackend() {
  const enabled = !!useRuntimeConfig().public.backendEnabled
  const config = useRuntimeConfig().public
  const devAuth = !!config.backendDevAuth
  // Debugging: with the development token the browser can call the backend itself (it must allow this origin with CORS).
  const directUrl = devAuth ? String(config.backendDirectUrl || '').replace(/\/+$/, '') : ''
  const directToken = directUrl ? String(config.backendDirectToken || '') : ''
  const direct = !!directUrl && !!directToken
  const user = useState<SessionUser | null>('session:user', () => null)

  async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, options: { query?: Record<string, unknown>, body?: unknown, expireOn401?: boolean, /** A success with no body (HTTP 202 and the like) returns null instead of failing. */ emptyOk?: boolean } = {}): Promise<T> {
    let response
    try {
      response = await $fetch.raw(`${direct ? directUrl : '/backend'}${path}`, {
        method, query: options.query, body: options.body as Record<string, unknown> | undefined, ignoreResponseError: true,
        ...(direct ? { headers: { token: directToken } } : {})
      })
    } catch {
      throw new BackendError(direct ? 'The browser could not reach the backend directly (check the address, the network and CORS)' : 'The server could not be reached')
    }
    const payload = emptySuccess(response.status, response._data) as { error?: { message?: unknown }, accepted?: boolean } | null
    if (response.status === 401) {
      if (devAuth) throw new BackendError('The backend did not accept the development token', 401) // there is no sign-in to go back to
      if (options.expireOn401 !== false) user.value = null // the session ended: the route guard sends the user to sign in
      throw new BackendError('Please sign in', 401)
    }
    if (payload && typeof payload === 'object' && payload.error && typeof payload.error === 'object') {
      throw new BackendError(String(payload.error.message ?? 'The backend request failed'), response.status)
    }
    if (payload && typeof payload === 'object' && payload.accepted === true) {
      if (options.emptyOk) return null as T
      throw new BackendError('The backend accepted the request but sent no data', response.status)
    }
    if (response.status >= 400) throw new BackendError(`The backend answered with an error (HTTP ${response.status})`, response.status)
    return unwrap<T>(response._data)
  }

  /** The address the browser calls directly, or null when everything goes through this app's own /backend. */
  return { enabled, call, directUrl: direct ? directUrl : null }
}
