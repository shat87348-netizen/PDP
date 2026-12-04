// Run: node scripts/generate-api-docs.ts
// Writes docs/api/openapi.json and docs/api/examples/*.json from the simulated API (deterministic: fixed date and clock).
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError } from '../server/utils/apiError.ts'
import { createMockStore, type MockStore } from '../server/utils/mockStore.ts'
import * as api from '../server/utils/mockApi.ts'
import { TASK_STATUSES, STAGE_STATUSES } from '../app/types/planning.ts'

const NOW = new Date('2026-11-12T01:00:00Z')            // Thursday 09:00 in Singapore
const OUT = new URL('../docs/api/', import.meta.url).pathname
const store: MockStore = createMockStore('2026-11-12', NOW)

// ---- Run the example calls in-process --------------------------------------------------------------------------------
interface Example { name: string, title: string, request: { method: string, path: string, body?: unknown }, response: { status: number, headers?: Record<string, string>, body: unknown } }
const examples: Example[] = []

function dispatch(method: string, rawPath: string, input?: unknown): api.ApiResult {
  const url = new URL(rawPath, 'http://x')
  const query = Object.fromEntries(url.searchParams)
  const parts = url.pathname.split('/').slice(2).map(decodeURIComponent)     // after /api
  const [a, b, c, d] = parts
  const key = `${method} /${parts.length ? a : ''}`
  if (method === 'GET' && a === 'satellites') return api.listSatellites(store)
  if (method === 'GET' && a === 'calendar') return api.getCalendar(store)
  if (method === 'GET' && a === 'equipment' && !b) return api.listEquipment(store)
  if (method === 'GET' && a === 'equipment' && b === 'maintenance') return api.listMaintenance(store, query)
  if (a === 'strategy') return method === 'GET' ? api.getStrategy(store) : api.putStrategy(store, input)
  if (a === 'tasks' && !b) return method === 'GET' ? api.listTasks(store, query) : api.postTask(store, input, NOW)
  if (a === 'tasks' && b && !c) return api.getTask(store, b)
  if (a === 'tasks' && c === 'relations') return api.putRelations(store, b!, input)
  if (a === 'tasks' && c === 'schedule') return api.putSchedule(store, b!, input)
  if (a === 'plans' && b === 'published') return method === 'GET' ? api.getPublishedPlan(store) : api.postPublishedPlan(store, input, NOW)
  if (a === 'execution' && b === 'lines' && !c) return api.listLines(store)
  if (a === 'execution' && b === 'lines' && d === 'commands') return api.postCommand(store, c!, input, NOW)
  if (a === 'feedback') return method === 'GET' ? api.getFeedback(store, query) : api.postFeedback(store, input)
  throw new Error(`no route for ${key}`)
}

function example(name: string, title: string, method: string, path: string, body?: unknown) {
  let response: Example['response']
  try {
    const r = dispatch(method, path, body)
    response = { status: r.status, ...(r.headers ? { headers: r.headers } : {}), body: r.body }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e
    response = { status: e.status, body: { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } } }
  }
  examples.push({ name, title, request: { method, path, ...(body === undefined ? {} : { body }) }, response })
}

const seg = (d: string, a: string, b: string) => ({ start: `${d}T${a}:00+08:00`, end: `${d}T${b}:00+08:00` })
const runId = ((api.listLines(store).body as Array<{ runId: string }>)[0])!.runId
const enc = encodeURIComponent(runId)

example('satellites-list', 'List satellites', 'GET', '/api/satellites')
example('calendar-get', 'Calendar: time zone, holidays, default working hours', 'GET', '/api/calendar')
example('equipment-list', 'List equipment (today\'s availability and bookings)', 'GET', '/api/equipment')
example('equipment-maintenance', 'Maintenance windows overlapping a date range', 'GET', '/api/equipment/maintenance?from=2026-11-19&to=2026-11-25')
example('strategy-get', 'Get the scheduling strategy', 'GET', '/api/strategy')
example('tasks-list', 'List tasks of a satellite', 'GET', '/api/tasks?satelliteId=sat-b')
example('tasks-get-running', 'Get one task (running, with downstream feedback)', 'GET', '/api/tasks/A-1')
example('tasks-get-unconfigured', 'Get one task (prerequisites not saved yet)', 'GET', '/api/tasks/A-4')
example('tasks-create', 'Create a task', 'POST', '/api/tasks', { satelliteId: 'sat-c', name: 'Battery test', plannedHours: 27 })
example('tasks-relations-put', 'Save prerequisites (empty list = explicitly none)', 'PUT', '/api/tasks/C-1/relations', { expectedVersion: 1, predecessors: [] })
example('tasks-schedule-put', 'Set device and occupied intervals', 'PUT', '/api/tasks/C-1/schedule', { expectedVersion: 2, equipment: 'Device E', segments: [seg('2026-11-16', '09:00', '18:00'), seg('2026-11-17', '09:00', '18:00')] })
example('strategy-put', 'Change the strategy (returns the impact)', 'PUT', '/api/strategy', { nodeOverdueDays: 3, taskBufferDays: 1, skipHolidays: true, workStart: '09:00', workEnd: '17:00' })
example('plan-get', 'Published plan (monitoring snapshot)', 'GET', '/api/plans/published')
example('plan-publish', 'Publish the current schedule ("Complete")', 'POST', '/api/plans/published', { baseVersion: 1 })
example('lines-list', 'Today\'s execution lines', 'GET', '/api/execution/lines')
example('line-command-pause', 'Stop a running line', 'POST', `/api/execution/lines/${enc}/commands`, { action: 'pause' })
example('line-command-resume', 'Continue a stopped line', 'POST', `/api/execution/lines/${enc}/commands`, { action: 'resume' })
example('feedback-get', 'Latest downstream report of a task', 'GET', '/api/feedback?taskId=A-1')
example('feedback-post', 'Downstream system pushes a report', 'POST', '/api/feedback', { taskId: 'A-1', report: { source: 'Downstream execution system', receivedAt: '2026-11-12T05:00:00Z', taskStatus: 'succeeded', stages: [{ id: 'prepare', name: 'Preparation', status: 'succeeded' }, { id: 'run', name: 'Equipment test', status: 'succeeded' }] } })
// errors
example('error-not-found', '404 - unknown task', 'GET', '/api/tasks/Z-9')
example('error-invalid-request', '400 - malformed request', 'POST', '/api/tasks', { satelliteId: 'sat-c', name: '', plannedHours: 27 })
example('error-rule-violation', '422 - a business rule rejects the change', 'PUT', '/api/tasks/C-1/schedule', { expectedVersion: 3, equipment: 'Device E', segments: [seg('2026-11-16', '09:15', '18:00')] })
example('error-version-conflict', '409 - someone else changed the task', 'PUT', '/api/tasks/C-1/relations', { expectedVersion: 1, predecessors: [] })
example('error-plan-conflict', '409 - the published plan moved on', 'POST', '/api/plans/published', { baseVersion: 1 })
example('error-command-rejected', '422 - the line cannot take that command', 'POST', `/api/execution/lines/${enc}/commands`, { action: 'start' })
example('error-no-feedback', '404 - no report yet', 'GET', '/api/feedback?taskId=A-2')

rmSync(join(OUT, 'examples'), { recursive: true, force: true })
mkdirSync(join(OUT, 'examples'), { recursive: true })
examples.forEach((e, i) => writeFileSync(join(OUT, 'examples', `${String(i + 1).padStart(2, '0')}-${e.name}.json`), `${JSON.stringify({ title: e.title, request: e.request, response: e.response }, null, 2)}\n`))

// ---- OpenAPI ----------------------------------------------------------------------------------------------------------
const byName = new Map(examples.map(e => [e.name, e]))
const body = (name: string) => byName.get(name)!.response.body
const reqBody = (name: string) => byName.get(name)!.request.body
const R = (n: string) => ({ $ref: `#/components/schemas/${n}` })
const json = (schema: unknown, example?: unknown) => ({ 'application/json': { schema, ...(example === undefined ? {} : { example }) } })
const arr = (items: unknown) => ({ type: 'array', items })
const str = (description?: string, extra: Record<string, unknown> = {}) => ({ type: 'string', ...(description ? { description } : {}), ...extra })
const nullable = (schema: Record<string, unknown>) => ({ ...schema, nullable: true })
const errorRef = (description: string, example: string) => ({ description, content: json(R('Error'), body(example)) })
const errs = {
  400: { description: 'Malformed request (INVALID_REQUEST)', content: json(R('Error'), body('error-invalid-request')) },
  404: { description: 'Not found (NOT_FOUND)', content: json(R('Error'), body('error-not-found')) },
  409: { description: 'Version conflict (VERSION_CONFLICT)', content: json(R('Error'), body('error-version-conflict')) },
  422: { description: 'A business rule rejects the change (RULE_VIOLATION)', content: json(R('Error'), body('error-rule-violation')) }
}
const pick = (...codes: Array<keyof typeof errs>) => Object.fromEntries(codes.map(c => [String(c), errs[c]]))
const ok = (schema: unknown, name: string, description = 'Success', status = '200') => ({ [status]: { description, content: json(schema, body(name)) } })
const idParam = { name: 'id', in: 'path', required: true, schema: str(), example: 'A-1', description: 'Task ID, for example A-1' }

const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Satellite Test Task Planning API (simulated)',
    version: '0.1.0',
    description: 'Contract the planning front end expects from the backend. Every endpoint below is simulated by this project (server/api), with realistic seed data, so it can be called today. See README.md in this folder for conventions (time, errors, concurrency).'
  },
  servers: [{ url: 'http://localhost:3003', description: 'Local simulation' }],
  tags: [
    { name: 'Reference data' }, { name: 'Strategy' }, { name: 'Tasks' }, { name: 'Plan' }, { name: 'Execution' }, { name: 'Feedback' }, { name: 'Simulation only', description: 'Not part of the real API' }
  ],
  paths: {
    '/api/satellites': { get: { tags: ['Reference data'], summary: 'List satellites', description: 'The satellite catalog. Tasks refer to a satellite by `id`; `code` is the prefix of local task IDs.', responses: ok(arr(R('Satellite')), 'satellites-list') } },
    '/api/calendar': { get: { tags: ['Reference data'], summary: 'Time zone, holidays and default working hours', responses: ok(R('Calendar'), 'calendar-get') } },
    '/api/equipment': { get: { tags: ['Reference data'], summary: 'List equipment', description: 'Every known device, including idle ones. `inAutoAllocationPool` devices are the ones automatic allocation may choose; any device can be assigned manually.', responses: ok(arr(R('Equipment')), 'equipment-list') } },
    '/api/equipment/maintenance': { get: { tags: ['Reference data'], summary: 'Maintenance windows', description: 'Windows overlapping `from`..`to` (inclusive plant-local dates). Both bounds are optional.', parameters: [{ name: 'from', in: 'query', schema: str(undefined, { format: 'date' }), example: '2026-11-19' }, { name: 'to', in: 'query', schema: str(undefined, { format: 'date' }), example: '2026-11-25' }], responses: { ...ok(arr(R('Maintenance')), 'equipment-maintenance'), ...pick(400) } } },
    '/api/strategy': {
      get: { tags: ['Strategy'], summary: 'Get the scheduling strategy', responses: ok(R('Strategy'), 'strategy-get') },
      put: { tags: ['Strategy'], summary: 'Change the scheduling strategy', description: 'The planned duration of a task is in hours, so changing the working hours never changes how long a task takes; scheduled work outside the new hours becomes overtime. The response says what changed.', requestBody: { required: true, content: json(R('Strategy'), reqBody('strategy-put')) }, responses: { ...ok(R('StrategyChange'), 'strategy-put'), ...pick(400, 422) } }
    },
    '/api/tasks': {
      get: { tags: ['Tasks'], summary: 'List tasks', parameters: [{ name: 'satelliteId', in: 'query', schema: str(), example: 'sat-b' }, { name: 'status', in: 'query', schema: { type: 'string', enum: [...TASK_STATUSES] } }], responses: { ...ok(arr(R('Task')), 'tasks-list'), ...pick(400) } },
      post: { tags: ['Tasks'], summary: 'Create a task', description: 'Starts in `pending_arrangement` with no prerequisites configured and no schedule. The response carries a `Location` header.', requestBody: { required: true, content: json({ type: 'object', required: ['satelliteId', 'name', 'plannedHours'], properties: { satelliteId: str(), name: str('1-100 characters'), plannedHours: { type: 'integer', minimum: 1, description: 'Planned duration in whole hours' } } }, reqBody('tasks-create')) }, responses: { ...ok(R('Task'), 'tasks-create', 'Created', '201'), ...pick(400, 422) } }
    },
    '/api/tasks/{id}': { get: { tags: ['Tasks'], summary: 'Get a task', parameters: [idParam], responses: { ...ok(R('Task'), 'tasks-get-running'), ...pick(404) } } },
    '/api/tasks/{id}/relations': { put: { tags: ['Tasks'], summary: 'Save prerequisites', description: 'Replaces the prerequisite list. An empty list is an explicit "no prerequisites" (different from never configured). Prerequisites must be other active tasks of the same satellite and must not form a cycle. Locked tasks (running, interrupted, ended, cancelled) are rejected.', parameters: [idParam], requestBody: { required: true, content: json({ type: 'object', required: ['expectedVersion', 'predecessors'], properties: { expectedVersion: { type: 'integer' }, predecessors: arr(str()) } }, reqBody('tasks-relations-put')) }, responses: { ...ok(R('Task'), 'tasks-relations-put'), ...pick(400, 404, 409, 422) } } },
    '/api/tasks/{id}/schedule': { put: { tags: ['Tasks'], summary: 'Set device and occupied intervals', description: 'Replaces the task\'s intervals. Rules: timestamps on 30-minute boundaries, at most one interval per day, none crossing midnight, device from the catalog, task not running/finished. Time outside working hours is accepted and counts as overtime; resource clashes are accepted too and surface as issues when the task is started. A dispatched task returns to `pending_dispatch`.', parameters: [idParam], requestBody: { required: true, content: json({ type: 'object', required: ['expectedVersion', 'equipment', 'segments'], properties: { expectedVersion: { type: 'integer' }, equipment: str(), segments: arr(R('Segment')) } }, reqBody('tasks-schedule-put')) }, responses: { ...ok(R('Task'), 'tasks-schedule-put'), ...pick(400, 404, 409, 422) } } },
    '/api/plans/published': {
      get: { tags: ['Plan'], summary: 'Published plan', description: 'The snapshot the monitoring views read. 404 `NO_PUBLISHED_PLAN` until the first publish.', responses: { ...ok(R('Plan'), 'plan-get'), 404: { description: 'Nothing published yet (NO_PUBLISHED_PLAN)', content: json(R('Error'), { error: { code: 'NO_PUBLISHED_PLAN', message: 'No plan has been published yet' } }) } } },
      post: { tags: ['Plan'], summary: 'Publish the current schedule', description: 'Snapshots every task as it is now. `baseVersion` is the plan version you last saw (0 when none): a mismatch is 409 `VERSION_CONFLICT`.', requestBody: { required: true, content: json({ type: 'object', required: ['baseVersion'], properties: { baseVersion: { type: 'integer', minimum: 0 } } }, reqBody('plan-publish')) }, responses: { ...ok(R('Plan'), 'plan-publish', 'Published', '201'), 409: errorRef('The published plan moved on (VERSION_CONFLICT)', 'error-plan-conflict') } }
    },
    '/api/execution/lines': { get: { tags: ['Execution'], summary: 'Today\'s execution lines', description: 'Tasks with work today, grouped by prerequisites (or by a "Move to Today" batch). Commands go to the line\'s `runId`; operate it from its head task.', responses: ok(arr(R('ExecutionLine')), 'lines-list') } },
    '/api/execution/lines/{runId}/commands': { post: { tags: ['Execution'], summary: 'Start, stop, continue or end a line', description: 'The run ID contains `:` and `|`, so URL-encode it. The simulated execution system accepts what the rules allow (start needs a saved, conflict-free plan and succeeded external prerequisites; stop needs a running line; continue needs a stopped one; end closes any unfinished line) and answers 422 `COMMAND_REJECTED` otherwise.', parameters: [{ name: 'runId', in: 'path', required: true, schema: str(), example: runId }], requestBody: { required: true, content: json({ type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['start', 'pause', 'resume', 'end'] } } }, reqBody('line-command-pause')) }, responses: { ...ok(R('CommandAck'), 'line-command-pause', 'Accepted'), 400: errs[400], 404: errs[404], 409: { description: 'No plan published (NO_PUBLISHED_PLAN)', content: json(R('Error')) }, 422: errorRef('Rejected (COMMAND_REJECTED)', 'error-command-rejected') } } },
    '/api/feedback': {
      get: { tags: ['Feedback'], summary: 'Latest downstream report of a task', description: 'Read-only in the UI. 404 `NO_FEEDBACK` when the task has none yet.', parameters: [{ name: 'taskId', in: 'query', required: true, schema: str(), example: 'A-1' }], responses: { ...ok(R('Feedback'), 'feedback-get'), 400: errs[400], 404: errs[404] } },
      post: { tags: ['Feedback'], summary: 'Downstream system pushes a report', description: 'Stages always update. A reported `taskStatus` is adopted unless it would undo a finished task, reopen an ended line or restart a stopped one; when a task in a running line succeeds, the tasks waiting for it start.', requestBody: { required: true, content: json({ type: 'object', required: ['taskId', 'report'], properties: { taskId: str(), report: R('Feedback') } }, reqBody('feedback-post')) }, responses: { ...ok({ type: 'object', properties: { accepted: { type: 'boolean' }, taskId: str(), taskStatus: { type: 'string', enum: [...TASK_STATUSES] } } }, 'feedback-post', 'Accepted'), ...pick(400, 404, 422) } }
    },
    '/api/_mock/reset': { post: { tags: ['Simulation only'], summary: 'Restore the seed data', description: 'Optionally pin the simulated "today" (`{ "today": "2026-11-12" }`).', requestBody: { content: json({ type: 'object', properties: { today: str(undefined, { format: 'date' }) } }) }, responses: { 200: { description: 'Reset', content: json({ type: 'object' }, { reset: true, today: '2026-11-12', tasks: 6 }) } } } }
  },
  components: {
    schemas: {
      Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string', enum: ['INVALID_REQUEST', 'NOT_FOUND', 'VERSION_CONFLICT', 'RULE_VIOLATION', 'COMMAND_REJECTED', 'NO_PUBLISHED_PLAN', 'NO_FEEDBACK'] }, message: str('Human readable, safe to show to a user'), details: { type: 'object', additionalProperties: true } } } } },
      Satellite: { type: 'object', required: ['id', 'code', 'name'], properties: { id: str('Stable external ID'), code: str('Short code; prefix of task IDs'), name: str() } },
      Calendar: { type: 'object', properties: { timeZone: str(), utcOffset: str(), weekendDays: arr(str()), holidays: arr({ type: 'object', properties: { date: str(undefined, { format: 'date' }), name: str() } }), defaultWorkingHours: { type: 'object', properties: { start: str(), end: str() } } } },
      Equipment: { type: 'object', properties: { id: str(), name: str(), inAutoAllocationPool: { type: 'boolean' }, status: { type: 'string', enum: ['available', 'maintenance'], description: 'As of today' }, bookedToday: arr(str('Task IDs')) } },
      Maintenance: { type: 'object', properties: { equipment: str(), from: str(undefined, { format: 'date' }), to: str('Inclusive', { format: 'date' }), label: str() } },
      Strategy: { type: 'object', required: ['nodeOverdueDays', 'taskBufferDays', 'skipHolidays', 'workStart', 'workEnd'], properties: { nodeOverdueDays: { type: 'integer', minimum: 1, maximum: 30, description: 'Milestone lateness (days) at which a warning escalates' }, taskBufferDays: { type: 'integer', minimum: 0, maximum: 30, description: 'Days after a predecessor ends before a dependent may start' }, skipHolidays: { type: 'boolean' }, workStart: str('HH:mm on a 30-minute step', { example: '09:00' }), workEnd: str('HH:mm, after workStart', { example: '18:00' }) } },
      StrategyChange: { type: 'object', properties: { strategy: R('Strategy'), impact: { type: 'object', properties: { newOvertime: arr(str('Task IDs')), blockingBefore: { type: 'integer' }, blockingAfter: { type: 'integer' }, needsRepublish: { type: 'boolean' } } } } },
      Segment: { type: 'object', required: ['start', 'end'], description: 'One interval of occupied time (end exclusive).', properties: { start: str('ISO 8601, 30-minute boundary', { format: 'date-time', example: '2026-11-12T09:00:00+08:00' }), end: str(undefined, { format: 'date-time', example: '2026-11-12T18:00:00+08:00' }) } },
      FeedbackStage: { type: 'object', required: ['id', 'name', 'status'], properties: { id: str('Unique within the report'), name: str(), status: { type: 'string', enum: [...STAGE_STATUSES] }, detail: str(), startedAt: nullable(str(undefined, { format: 'date-time' })), finishedAt: nullable(str(undefined, { format: 'date-time' })) } },
      Feedback: { type: 'object', required: ['stages'], properties: { source: str(), receivedAt: nullable(str(undefined, { format: 'date-time' })), taskStatus: nullable({ type: 'string', enum: ['running', 'succeeded', 'failed', 'interrupted', 'cancelled'] }), stages: { ...arr(R('FeedbackStage')), minItems: 1, description: 'In execution order' } } },
      Task: { type: 'object', properties: { id: str('<satellite code>-<n>; repeat runs are <original>-R<n>'), satelliteId: str(), name: str(), plannedHours: { type: 'integer', description: 'Planned duration in whole hours (the backend\'s `duration`)' }, plannedWorkHours: { type: 'number' }, scheduledWorkHours: { type: 'number' }, predecessors: arr(str()), relationsConfigured: { type: 'boolean' }, status: { type: 'string', enum: [...TASK_STATUSES] }, arranged: { type: 'boolean' }, requestedDate: nullable(str(undefined, { format: 'date' })), equipment: nullable(str()), segments: arr(R('Segment')), start: nullable(str(undefined, { format: 'date-time' })), end: nullable(str(undefined, { format: 'date-time' })), milestone: nullable(str(undefined, { format: 'date' })), planningIssue: nullable(str('Why automatic allocation failed')), repeatOf: nullable(str()), executionLineId: nullable(str()), executionLineState: nullable({ type: 'string', enum: ['idle', 'running', 'paused', 'failed', 'completed', 'ended'] }), monitorLineId: nullable(str()), feedback: nullable(R('Feedback')), createdAt: str(undefined, { format: 'date-time' }), version: { type: 'integer', description: 'Send back as expectedVersion when updating' } } },
      Plan: { type: 'object', properties: { version: { type: 'integer' }, savedAt: str(undefined, { format: 'date-time' }), strategy: R('Strategy'), satellites: arr(R('Satellite')), tasks: arr(R('Task')) } },
      ExecutionLine: { type: 'object', properties: { runId: str(), day: str(undefined, { format: 'date' }), headTaskId: str(), taskIds: arr(str()), state: { type: 'string', enum: ['idle', 'running', 'paused', 'failed', 'completed', 'ended'] }, allowedActions: arr({ type: 'string', enum: ['start', 'pause', 'resume', 'end'] }) } },
      CommandAck: { type: 'object', properties: { accepted: { type: 'boolean' }, runId: str(), action: str(), state: str(), allowedActions: arr(str()), tasks: arr({ type: 'object', properties: { id: str(), status: str() } }), ackedAt: str(undefined, { format: 'date-time' }) } }
    }
  }
}
writeFileSync(join(OUT, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`)
console.log(`Wrote ${examples.length} examples and openapi.json to docs/api/ (${readdirSync(join(OUT, 'examples')).length} files)`)
