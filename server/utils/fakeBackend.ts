/**
 * A local stand-in for the real backend (Apifox project 9042939), for development and tests without credentials. It follows
 * the documented contract and what we observed from the real server: every answer is `{ data, code, msg }`, business
 * errors are HTTP 200 with `code: 400`, and a missing or unknown token is an empty HTTP 401. Only the endpoints the app
 * currently uses are implemented. Accounts: demo / demo (the real server's accounts are not known here).
 *
 * Tasks: `POST /task/save` creates a task when `id` is missing and updates it when `id` exists (assumed: the real server's
 * behaviour is an open question). A task is returned with a run `state` and its prerequisites as `predecessorTasks` (as seen from the real server).
 */
export interface FakeResponse { status: number, json: unknown }

const ok = (data: unknown): FakeResponse => ({ status: 200, json: { data, code: 200, msg: 'success' } })
const refused = (msg: string): FakeResponse => ({ status: 200, json: { data: null, code: 400, msg } })
const unauthenticated: FakeResponse = { status: 401, json: null }

interface Account { id: number, userName: string, nickName: string, password: string, roleCode: string, commander: boolean }
const ACCOUNTS: Account[] = [{ id: 1, userName: 'demo', nickName: 'Demo user', password: 'demo', roleCode: 'ADMIN', commander: true }]

const SATELLITES = [
  { id: 'sat-a', satCode: 'SAT-A01', code: 'A', satName: 'Satellite A', series: 'Series 1', serviceAddress: '10.0.1.11:9000' },
  { id: 'sat-b', satCode: 'SAT-B01', code: 'B', satName: 'Satellite B', series: 'Series 1', serviceAddress: '10.0.1.12:9000' },
  { id: 'sat-c', satCode: 'SAT-C01', code: 'C', satName: 'Satellite C', series: 'Series 2', serviceAddress: '10.0.1.13:9000' }
]


interface FakeSpecNode { id: string, name: string, isLeaf: boolean, mainVersion?: string, testStage?: string, important?: boolean, satId: string, children?: FakeSpecNode[] }
const SPEC_TREE: FakeSpecNode[] = [
  { id: 'spec-env', name: 'Environmental tests', isLeaf: false, satId: 'sat-a', children: [
    { id: 'item-tvac', name: 'Thermal vacuum test', isLeaf: true, mainVersion: 'V1.2', testStage: 'Integration', important: true, satId: 'sat-a' },
    { id: 'item-vib', name: 'Vibration test', isLeaf: true, mainVersion: 'V1.0', testStage: 'Integration', satId: 'sat-a' }
  ] },
  { id: 'spec-fn', name: 'Functional tests', isLeaf: false, satId: 'sat-a', children: [
    { id: 'item-ant', name: 'Antenna deployment', isLeaf: true, mainVersion: 'V2.0', testStage: 'Delivery', satId: 'sat-b' },
    { id: 'item-pwr', name: 'Power bus check', isLeaf: true, mainVersion: 'V1.1', testStage: 'Delivery', satId: 'sat-a' }
  ] }
]
function pruneSpec(nodes: FakeSpecNode[], keyword: string, satId: string): FakeSpecNode[] {
  const out: FakeSpecNode[] = []
  for (const node of nodes) {
    if (node.isLeaf) {
      if ((!satId || node.satId === satId) && (!keyword || node.name.toLowerCase().includes(keyword))) out.push(node)
      continue
    }
    const children = pruneSpec(node.children ?? [], keyword, satId)
    if (children.length) out.push({ ...node, children })
  }
  return out
}
interface FakeTask { id: string, satId: string, testItemId: string | null, name: string, startDate: string | null, duration: number, predecessorTaskIds: string[] }
const seedTasks = (): FakeTask[] => [
  { id: 'T0001', satId: 'sat-a', testItemId: null, name: 'Thermal vacuum test', startDate: '2026-11-16', duration: 18, predecessorTaskIds: [] },
  { id: 'T0002', satId: 'sat-a', testItemId: null, name: 'Vibration test', startDate: null, duration: 9, predecessorTaskIds: ['T0001'] },
  { id: 'T0003', satId: 'sat-b', testItemId: null, name: 'Antenna deployment', startDate: '2026-11-17', duration: 27, predecessorTaskIds: [] }
]
let tasks = seedTasks()
let positions = new Map<string, { taskId: string, moduleType: string, x: number, y: number }>()
let nextTaskNumber = 4
/** The real backend (seen by the probe) also returns a run `state` and the prerequisites as `predecessorTasks`; the real names look like the app's own statuses in PascalCase (`PendingDispatch` was seen); the rest are the same words. */
const stateOf = (task: FakeTask) => ({ running: 'Running', paused: 'Interrupted', stopped: 'Ended' } as Record<string, string>)[running.get(task.id) ?? ''] ?? (task.startDate ? 'PendingDispatch' : 'PendingArrangement')
const taskView = ({ predecessorTaskIds, ...task }: FakeTask) => ({
  ...task, state: stateOf(task as FakeTask),
  predecessorTasks: predecessorTaskIds.map((id) => { const p = tasks.find(t => t.id === id); return { id, name: p?.name ?? id } })
})

const initialConfig = () => ({ id: 1, nodeOverdue: 3, taskBuffer: 1, skipHolidays: true, workStartTime: '09:00:00', workEndTime: '18:00:00' })
let config = initialConfig()
const sessions = new Map<string, Account>()

/** Stand-in run state per task: only Start -> running, Pause -> paused, Stop -> stopped are known. */
let running = new Map<string, 'running' | 'paused' | 'stopped'>()

export function resetFakeBackend(): void {
  config = initialConfig()
  sessions.clear()
  tasks = seedTasks()
  nextTaskNumber = 4
  positions = new Map()
  running = new Map()
}

const validDate = (v: unknown): v is string => {
  if (typeof v !== 'string') return false
  const date = v.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
}

/** Would giving `taskId` these prerequisites create a loop? */
function loops(taskId: string, preds: string[]): boolean {
  const seen = new Set<string>()
  const stack = [...preds]
  while (stack.length) {
    const id = stack.pop()!
    if (id === taskId) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(tasks.find(t => t.id === id)?.predecessorTaskIds ?? []))
  }
  return false
}

const timeSlot = (value: unknown): number | null => {
  const m = typeof value === 'string' ? /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(value) : null
  if (!m || Number(m[3] ?? 0) !== 0 || Number(m[1]) > 23 || (m[2] !== '00' && m[2] !== '30')) return null
  return Number(m[1]) * 2 + Number(m[2]) / 30
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Handles one request. `token` is the value of the `token` header (or undefined). */
export function handleFakeBackend(method: string, path: string, token: string | undefined, body: unknown, query: Record<string, unknown> = {}): FakeResponse {
  const m = method.toUpperCase()

  if (m === 'POST' && path === '/auth/login') {
    const b = isObject(body) ? body : {}
    const account = ACCOUNTS.find(a => a.userName === b.userName)
    if (!account) return refused('账号不存在')
    if (account.password !== b.password) return refused('密码错误')
    const issued = crypto.randomUUID().replaceAll('-', '')
    sessions.set(issued, account)
    return ok(issued)
  }

  // Everything below needs a valid token.
  const account = token === 'dev' ? ACCOUNTS[0] : token ? sessions.get(token) : undefined // `token: dev` is the development token: always accepted
  if (!account) return unauthenticated

  if (m === 'GET' && path === '/auth/currentUser') {
    return ok({ id: account.id, userName: account.userName, nickName: account.nickName, roleCode: account.roleCode, createTime: '2026-01-01T00:00:00', commander: account.commander })
  }
  if (m === 'POST' && path === '/auth/logout') {
    sessions.delete(token!)
    return ok(null)
  }
  if (m === 'GET' && path === '/satellite/all') return ok(SATELLITES)
  if (m === 'GET' && path === '/globalConfig') return ok(config)
  if (m === 'GET' && path === '/testSpecification/tree') {
    const keyword = String(([] as unknown[]).concat(query.keyword ?? [])[0] ?? '').trim().toLowerCase()
    if (keyword === '__pending') return { status: 202, json: null } // like the real server's first answers: accepted, no body
    const satId = String(([] as unknown[]).concat(query.satId ?? [])[0] ?? '')
    return ok(pruneSpec(SPEC_TREE, keyword, satId))
  }
  if (m === 'POST' && path === '/globalConfig') {
    const b = isObject(body) ? body : null
    if (!b) return refused('请求参数错误')
    const overdue = Number(b.nodeOverdue)
    const buffer = Number(b.taskBuffer)
    if (!Number.isInteger(overdue) || overdue < 1 || overdue > 30) return refused('节点逾期天数须为 1-30 的整数')
    if (!Number.isInteger(buffer) || buffer < 0 || buffer > 30) return refused('任务间隔缓冲须为 0-30 的整数')
    const start = timeSlot(b.workStartTime)
    const end = timeSlot(b.workEndTime)
    if (start === null || end === null) return refused('工作时间须为 30 分钟的整数倍')
    if (end <= start) return refused('下班时间须晚于上班时间')
    if (typeof b.skipHolidays !== 'boolean') return refused('请选择是否跳过节假日')
    config = { id: config.id, nodeOverdue: overdue, taskBuffer: buffer, skipHolidays: b.skipHolidays, workStartTime: String(b.workStartTime), workEndTime: String(b.workEndTime) }
    return ok(config)
  }

  if (m === 'GET' && path === '/task/list') {
    const asked = ([] as unknown[]).concat(query.satIds ?? []).flatMap(v => String(v).split(',')).filter(Boolean)
    return ok(SATELLITES.filter(sat => !asked.length || asked.includes(sat.id)).map(sat => ({ satId: sat.id, satName: sat.satName, tasks: tasks.filter(t => t.satId === sat.id).map(taskView) })))
  }

  if (m === 'POST' && path === '/task/save') {
    const b = isObject(body) ? body : null
    if (!b) return refused('请求参数错误')
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    if (!name || name.length > 100) return refused('任务名称不能为空且不超过 100 个字符')
    if (!Number.isInteger(b.duration) || (b.duration as number) < 1) return refused('任务时长（小时）须为大于 0 的整数')
    if (!SATELLITES.some(sat => sat.id === b.satId)) return refused('卫星不存在')
    if (b.testItemId != null && b.testItemId !== '' && !JSON.stringify(SPEC_TREE).includes(`"id":${JSON.stringify(b.testItemId)}`)) return refused('测试项不存在')
    if (b.startDate !== null && b.startDate !== undefined && !validDate(b.startDate)) return refused('开始日期格式不正确')
    const preds = Array.isArray(b.predecessorTaskIds) ? (b.predecessorTaskIds as unknown[]).map(String) : []
    const existing = typeof b.id === 'string' && b.id ? tasks.find(t => t.id === b.id) : undefined
    if (typeof b.id === 'string' && b.id && !existing) return refused('任务不存在')
    if (existing && existing.satId !== b.satId) return refused('不能更换任务所属卫星')
    const id = existing?.id ?? `T${String(nextTaskNumber).padStart(4, '0')}`
    for (const p of preds) {
      const pred = tasks.find(t => t.id === p)
      if (!pred || pred.satId !== b.satId || p === id) return refused('前置任务必须是同一颗卫星的其他任务')
    }
    if (loops(id, preds)) return refused('前置关系形成闭环')
    const saved: FakeTask = { id, satId: String(b.satId), testItemId: typeof b.testItemId === 'string' ? b.testItemId : null, name, startDate: b.startDate ? String(b.startDate).slice(0, 10) : null, duration: b.duration as number, predecessorTaskIds: [...new Set(preds)] }
    if (existing) tasks = tasks.map(t => t.id === id ? saved : t)
    else { tasks = [...tasks, saved]; nextTaskNumber++ }
    return ok(taskView(saved))
  }

  if (m === 'POST' && path === '/task/position/save') {
    const b = isObject(body) ? body : null
    if (!b || typeof b.taskId !== 'string' || !tasks.some(t => t.id === b.taskId)) return refused('任务不存在')
    if (b.moduleType !== 'TaskManage' && b.moduleType !== 'TaskMonitor') return refused('模块类型不正确')
    if (typeof b.x !== 'number' || typeof b.y !== 'number' || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return refused('位置坐标不正确')
    positions.set(`${b.taskId}|${b.moduleType}`, { taskId: b.taskId, moduleType: b.moduleType, x: b.x, y: b.y })
    return ok(null)
  }
  if (m === 'GET' && path === '/task/position') {
    const taskId = typeof query.taskId === 'string' ? query.taskId : ''
    if (!tasks.some(t => t.id === taskId)) return refused('任务不存在')
    if (query.moduleType !== 'TaskManage' && query.moduleType !== 'TaskMonitor') return refused('模块类型不正确')
    return ok(positions.get(`${taskId}|${query.moduleType}`) ?? null) // assumed: no saved position = data null
  }

  if (m === 'PUT' && path === '/task/control') {
    const b = isObject(body) ? body : null
    const task = b ? tasks.find(t => t.id === b.taskId) : undefined
    if (!b || !task) return refused('任务不存在')
    if (task.satId !== b.satId) return refused('任务不属于该卫星')
    if (b.controlType !== 'Start' && b.controlType !== 'Pause' && b.controlType !== 'Stop') return refused('控制类型不正确')
    const now = running.get(task.id)
    if (b.controlType === 'Start') {
      if (now === 'running') return refused('任务已在运行')
      if (now === 'stopped') return refused('任务已结束')
      running.set(task.id, 'running')
    } else if (b.controlType === 'Pause') {
      if (now !== 'running') return refused('只有运行中的任务可以暂停')
      running.set(task.id, 'paused')
    } else {
      if (now !== 'running' && now !== 'paused') return refused('任务未在运行')
      running.set(task.id, 'stopped')
    }
    return ok(null)
  }

  const taskPath = /^\/task\/([^/]+)(?:\/(schedule|unschedule))?$/.exec(path)
  if (taskPath && !['list', 'save', 'control', 'position'].includes(taskPath[1]!)) {
    const [, id, action] = taskPath
    const task = tasks.find(t => t.id === id)
    if (m === 'DELETE' && !action) {
      if (!task) return refused('任务不存在')
      if (tasks.some(t => t.predecessorTaskIds.includes(task.id))) return refused('任务被其他任务作为前置依赖，不能删除')
      tasks = tasks.filter(t => t.id !== task.id)
      positions.delete(`${task.id}|TaskManage`)
      positions.delete(`${task.id}|TaskMonitor`)
      return ok(null)
    }
    if (m === 'POST' && action === 'schedule') {
      if (!task) return refused('任务不存在')
      const date = isObject(body) ? body.startDate : undefined
      if (!validDate(date)) return refused('开始日期格式不正确')
      const updated = { ...task, startDate: String(date).slice(0, 10) }
      tasks = tasks.map(t => t.id === task.id ? updated : t)
      return ok(taskView(updated))
    }
    if (m === 'POST' && action === 'unschedule') {
      if (!task) return refused('任务不存在')
      const updated = { ...task, startDate: null }
      tasks = tasks.map(t => t.id === task.id ? updated : t)
      return ok(taskView(updated))
    }
  }
  return { status: 404, json: { data: null, code: 404, msg: `${m} ${path} is not implemented by the stand-in` } }
}
