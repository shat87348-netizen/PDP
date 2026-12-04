import type { H3Event } from 'h3'
import { ApiError } from './apiError.ts'
import type { ApiResult } from './mockApi.ts'

/** Runs an API function and renders the outcome: the body with its status, or `{ error: { code, message, details? } }`. */
export async function respond(event: H3Event, fn: () => ApiResult | Promise<ApiResult>) {
  try {
    const result = await fn()
    setResponseStatus(event, result.status)
    for (const [name, value] of Object.entries(result.headers ?? {})) setResponseHeader(event, name, value)
    return result.body
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    setResponseStatus(event, error.status)
    return { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } }
  }
}
