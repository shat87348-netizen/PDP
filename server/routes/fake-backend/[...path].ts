import { handleFakeBackend } from '../../utils/fakeBackend.ts'

// The stand-in backend (see server/utils/fakeBackend.ts). Point the app at it with
//   NUXT_BACKEND_URL=http://localhost:3003/fake-backend   (and sign in as demo / demo)
// It is on in development, and in production only when NUXT_FAKE_BACKEND=true.
export default defineEventHandler(async (event) => {
  const { fakeBackend } = useRuntimeConfig()
  if (!import.meta.dev && !fakeBackend) {
    setResponseStatus(event, 404)
    return { error: { code: 'NOT_FOUND', message: 'Not found' } }
  }
  const method = event.method.toUpperCase()
  const body = ['POST', 'PUT'].includes(method) ? await readBody(event).catch(() => undefined) : undefined
  const result = handleFakeBackend(method, `/${getRouterParam(event, 'path') ?? ''}`, getRequestHeader(event, 'token'), body, getQuery(event))
  setResponseStatus(event, result.status)
  if (result.json === null || result.json === undefined) return send(event, '', 'text/plain') // an empty body, like the real server's empty answers
  return result.json
})
