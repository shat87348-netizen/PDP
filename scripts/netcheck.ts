// Shared by the probe scripts: say WHY the backend cannot be reached instead of "fetch failed".

/** The Node error code buried in a failed `fetch` (it is in `error.cause`). */
export function causeCode(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown, message?: unknown } } | null)?.cause
  return String(cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : error))
}

/** A sentence for a person: what the failure means and what to check. */
export function explainNetworkError(error: unknown, base: string): string {
  const host = new URL(base).host
  const code = causeCode(error)
  if (/CONNECT_TIMEOUT|ETIMEDOUT|timed out|aborted|TimeoutError/i.test(code) || (error as { name?: string })?.name === 'TimeoutError') {
    return `${host} did not answer (connection timed out). The machine is off or asleep, or you are on another network, or the VPN/tunnel to it is down. Try: ping ${host.split(':')[0]}`
  }
  if (/ECONNREFUSED/.test(code)) return `${host} refused the connection: the machine is reachable but nothing is listening on that port (is the backend running?)`
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return `the address ${host} could not be found`
  if (/EHOSTUNREACH|ENETUNREACH/.test(code)) return `there is no route to ${host} from this machine (network or VPN down?)`
  if (/ECONNRESET|UND_ERR_SOCKET|other side closed|terminated/i.test(code)) return `${host} closed the connection without answering (the backend dropped the call: look at its own log)`
  return `the call to ${host} failed (${code})`
}

/** One cheap read before anything else, so a dead address is reported at once, in plain words. Returns false when unreachable. */
export async function preflight(base: string, token: string | undefined, timeoutMs = 20_000): Promise<boolean> {
  const started = Date.now()
  try {
    const response = await fetch(`${base}/satellite/all`, { headers: token ? { token } : {}, signal: AbortSignal.timeout(timeoutMs) })
    console.log(`     reachable: GET /satellite/all -> HTTP ${response.status} in ${Date.now() - started} ms`)
    return true
  } catch (error) {
    console.error(`\nCANNOT REACH THE BACKEND after ${Date.now() - started} ms: ${explainNetworkError(error, base)}\nNothing was sent. Fix the connection and run this again.`)
    return false
  }
}
