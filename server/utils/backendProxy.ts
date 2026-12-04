/**
 * The only backend calls the front end may make. The proxy refuses everything else, so it cannot be used to reach
 * arbitrary paths on the backend host.
 */
const ROUTES: Array<[method: string, pattern: RegExp]> = [
  ['POST', /^\/auth\/login$/],
  ['POST', /^\/auth\/logout$/],
  ['GET', /^\/auth\/currentUser$/],
  ['GET', /^\/globalConfig$/],
  ['POST', /^\/globalConfig$/],
  ['GET', /^\/satellite\/all$/],
  ['GET', /^\/testSpecification\/tree$/],
  ['GET', /^\/task\/list$/],
  ['POST', /^\/task\/save$/],
  ['PUT', /^\/task\/control$/],
  ['GET', /^\/task\/position$/],
  ['POST', /^\/task\/position\/save$/],
  ['DELETE', /^\/task\/[^/]+$/],
  ['POST', /^\/task\/[^/]+\/schedule$/],
  ['POST', /^\/task\/[^/]+\/unschedule$/]
]

export function isAllowedBackendCall(method: string, path: string): boolean {
  if (!path.startsWith('/') || path.includes('..') || path.includes('//') || path.includes('\\') || path.includes('?') || path.includes('#')) return false
  const m = method.toUpperCase()
  // /task/position and /task/save must not be swallowed by the /task/{id} pattern
  if (m === 'DELETE' && (path === '/task/position' || path === '/task/save' || path === '/task/list' || path === '/task/control')) return false
  return ROUTES.some(([rm, pattern]) => rm === m && pattern.test(path))
}

export const BACKEND_TOKEN_COOKIE = 'backend-token'

export function buildBackendUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path}`
}

/**
 * What to tell the user when the backend could not be reached, from the error Node reported. `address` (host and port) is added
 * only in development, where it is the most useful clue (a wrong address is the usual cause); production never shows it.
 */
export function describeUpstreamFailure(error: unknown, address: string, showAddress: boolean): string {
  const code = (error as { code?: unknown } | null)?.code
  const text = error instanceof Error ? error.message : ''
  if (code === 'ECONNREFUSED') return showAddress ? `The backend refused the connection (nothing is listening at ${address})` : 'The backend refused the connection'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return showAddress ? `The backend address could not be found (${address})` : 'The backend address could not be found'
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'The backend host cannot be reached from this machine'
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || /socket hang up/i.test(text)) return 'The backend closed the connection without answering'
  if (/timed out/i.test(text) || code === 'ETIMEDOUT') return 'The backend did not answer in time'
  return 'The backend could not be reached'
}

