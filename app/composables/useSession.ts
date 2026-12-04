import { BackendError } from '~/utils/backend/mapping'
import type { SessionUser } from './useBackend'

/** The signed-in user (backend mode only). Passwords and tokens are never kept here: the token lives in an httpOnly cookie. */
export function useSession() {
  const { call } = useBackend()
  const devAuth = !!useRuntimeConfig().public.backendDevAuth
  const user = useState<SessionUser | null>('session:user', () => null)
  /** True once the session has been asked about at least once (after that, `user` is authoritative). */
  const checked = useState('session:checked', () => false)

  async function refresh(): Promise<void> {
    // Development token: there is no sign-in, so the session is always "a developer using token=dev".
    if (devAuth) {
      user.value = { id: 0, userName: 'dev', nickName: 'token=dev', roleCode: '', commander: false }
      checked.value = true
      return
    }
    try {
      const me = await call<Partial<SessionUser> & { id: number, userName: string }>('GET', '/auth/currentUser', { expireOn401: false })
      user.value = { id: me.id, userName: me.userName, nickName: me.nickName ?? '', roleCode: me.roleCode ?? '', commander: !!me.commander }
    } catch {
      user.value = null
    } finally {
      checked.value = true
    }
  }

  async function login(userName: string, password: string, sso = false): Promise<void> {
    if (!userName.trim() || !password) throw new BackendError('Enter your account and password')
    await call('POST', '/auth/login', { body: { userName: userName.trim(), password, sso }, expireOn401: false })
    await refresh()
    if (!user.value) throw new BackendError('Signed in, but the session could not be read. Try again.')
  }

  async function logout(): Promise<void> {
    try { await call('POST', '/auth/logout', { expireOn401: false }) } catch { /* the session is over either way */ }
    user.value = null
    checked.value = true
  }

  return { user, checked, refresh, login, logout }
}
