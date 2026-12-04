import http from 'node:http'
import https from 'node:https'
import { PassThrough } from 'node:stream'
import { BACKEND_TOKEN_COOKIE, buildBackendUrl, describeUpstreamFailure } from '../../../utils/backendProxy.ts'

// The live task status stream (GET /task/monitor, server-sent events), passed on to the page. A browser's EventSource cannot send
// the `token` header, so this route adds it, like the ordinary proxy does. It has no timeout (the stream stays open) and closes
// the backend connection as soon as the page goes away. Only this one path is reachable here.
export default defineEventHandler((event) => {
  const { backendUrl, backendDevToken } = useRuntimeConfig()
  if (!backendUrl) {
    setResponseStatus(event, 503)
    return { error: { code: 'BACKEND_NOT_CONFIGURED', message: 'No backend is configured (set NUXT_BACKEND_URL)' } }
  }
  const token = backendDevToken || getCookie(event, BACKEND_TOKEN_COOKIE)
  const url = new URL(buildBackendUrl(backendUrl, '/task/monitor'))
  const satId = getQuery(event).satId
  if (typeof satId === 'string' && satId) url.searchParams.set('satId', satId)

  setResponseHeaders(event, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' })
  const out = new PassThrough()
  const client = url.protocol === 'https:' ? https : http
  const request = client.request(url, { method: 'GET', headers: { accept: 'text/event-stream', ...(token ? { token } : {}) }, agent: new client.Agent({ keepAlive: false }) }, (upstream) => {
    if ((upstream.statusCode ?? 502) !== 200) {
      out.write(`event: backend-error\ndata: ${JSON.stringify({ status: upstream.statusCode ?? 502 })}\n\n`)
      out.end()
      upstream.resume()
      return
    }
    if (import.meta.dev) console.info(`[backend] GET ${url.toString()} -> stream open`)
    upstream.pipe(out)
  })
  request.on('error', (error) => {
    out.write(`event: backend-error\ndata: ${JSON.stringify({ message: describeUpstreamFailure(error, url.host, import.meta.dev) })}\n\n`)
    out.end()
  })
  // The page went away (the response closes): stop reading from the backend. (The request's own 'close' fires as soon as it was read.)
  event.node.res.on('close', () => { request.destroy(); out.destroy() })
  request.end()
  return sendStream(event, out)
})
