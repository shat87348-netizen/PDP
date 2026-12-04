/** An error with an HTTP status and a stable machine-readable code. Rendered as `{ error: { code, message, details? } }`. */
export class ApiError extends Error {
  status: number
  code: string
  details?: Record<string, unknown>

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, field?: string) => new ApiError(400, 'INVALID_REQUEST', message, field ? { field } : undefined)
export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what} was not found`)
export const conflict = (message: string, details?: Record<string, unknown>) => new ApiError(409, 'VERSION_CONFLICT', message, details)
export const ruleViolation = (message: string, code = 'RULE_VIOLATION') => new ApiError(422, code, message)
