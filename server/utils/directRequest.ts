import http from 'node:http'
import https from 'node:https'

export interface DirectResponse { status: number, text: string }

/**
 * An HTTP request made with Node's own client. Unlike `fetch`/`$fetch` under Nitro it never consults HTTP_PROXY, which on
 * developer machines is often a local tool that cannot reach an internal backend address.
 */
export function directRequest(url: URL, options: { method: string, headers?: Record<string, string>, body?: string, timeoutMs: number }): Promise<DirectResponse> {
  const client = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.body !== undefined) headers['content-length'] = String(Buffer.byteLength(options.body))
    // An agent of our own: the global one may have been replaced by a proxying agent that reads HTTP_PROXY.
    const agent = new client.Agent({ keepAlive: false })
    const request = client.request(url, { method: options.method, headers, timeout: options.timeoutMs, agent }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 502, text: Buffer.concat(chunks).toString('utf8') }))
      response.on('error', reject)
    })
    request.on('timeout', () => request.destroy(new Error('The request timed out')))
    request.on('error', reject)
    if (options.body !== undefined) request.write(options.body)
    request.end()
  })
}
