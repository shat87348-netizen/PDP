import { normalizeFeedback } from '../../app/utils/planning/feedback.ts'
import { getFeedback } from '../utils/mockApi.ts'
import { getMockStore } from '../utils/mockStore.ts'

// Downstream report for one task: GET ?taskId=<id>.
// With NUXT_FEEDBACK_API_URL set this proxies the real service (validated); otherwise it serves the simulated report.
export default defineEventHandler(async (event) => {
  const { taskId } = getQuery(event)
  if (typeof taskId !== 'string' || !taskId) throw createError({ statusCode: 400, statusMessage: 'taskId is required' })
  const { feedbackApiUrl } = useRuntimeConfig()
  if (!feedbackApiUrl) return respond(event, () => getFeedback(getMockStore(), { taskId }))
  let payload: unknown
  try {
    payload = await $fetch(feedbackApiUrl, { query: { taskId }, timeout: 8000 })
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'The downstream feedback service is unreachable' })
  }
  try {
    return normalizeFeedback((payload as { data?: unknown } | null)?.data ?? payload)
  } catch (error) {
    throw createError({ statusCode: 502, statusMessage: error instanceof Error ? error.message : 'Invalid downstream report' })
  }
})
