// Run: BACKEND_TOKEN=dev [BACKEND_URL=http://10.0.0.3:8050] node scripts/probe-backend.ts          (a development token: no sign-in)
//  or: BACKEND_USER=... BACKEND_PASSWORD=... [BACKEND_URL=http://10.0.0.3:8050] node scripts/probe-backend.ts
// Read-only check of the real backend against the adapter layer: signs in, reads satellites, strategy, tasks and the
// specification tree, and reports anything that does not fit (and what the success `code` looks like).
// The password and the token are never printed.
import { BackendError, executionStatusFromBackend, specTreeFromBackend, isWaitingState, predecessorIdsFromBackend, satelliteFromBackend, strategyFromBackend, taskFromBackend, unwrap, type BackendSatellite, type BackendTask } from '../app/utils/backend/mapping.ts'
import { DEFAULT_STRATEGY } from '../app/utils/planning/strategy.ts'
import { preflight } from './netcheck.ts'

const base = (process.env.BACKEND_URL ?? 'http://10.0.0.3:8050').replace(/\/+$/, '')
const user = process.env.BACKEND_USER
const password = process.env.BACKEND_PASSWORD
const devToken = process.env.BACKEND_TOKEN
if (!devToken && (!user || !password)) {
  console.error('Set BACKEND_TOKEN (for example dev), or BACKEND_USER and BACKEND_PASSWORD (and optionally BACKEND_URL). Nothing was sent.')
  process.exit(2)
}

let token = devToken ?? ''
const codes = new Set<unknown>()
async function call(method: string, path: string, body?: unknown): Promise<{ status: number, json: any }> {
  const response = await fetch(`${base}${path}`, {
    method, signal: AbortSignal.timeout(15_000),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (json && typeof json === 'object' && 'code' in json) codes.add(json.code)
  return { status: response.status, json }
}
const problems: string[] = []
/** Print a value for the report, cut short. Never used for the password, a token or the signed-in user. */
const show = (label: string, value: unknown) => console.log(`     ${label}: ${JSON.stringify(value)?.slice(0, 600)}`)
const note = (ok: boolean, text: string) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${text}`); if (!ok) problems.push(text) }

if (!(await preflight(base, devToken))) process.exit(1)
if (devToken) console.log('     using the development token from BACKEND_TOKEN (no sign-in)')
else {
  const login = await call('POST', '/auth/login', { userName: user, password, sso: false })
  note(login.status === 200, `POST /auth/login -> HTTP ${login.status}`)
  try { token = unwrap<string>(login.json); note(!!token, 'login returned a token') } catch (e) { note(false, `login refused: ${(e as Error).message}`) }
}
if (!token) { console.error('Cannot continue without a token.'); process.exit(1) }

async function read<T>(path: string, label: string): Promise<T | null> {
  const r = await call('GET', path)
  if (r.status !== 200) { note(false, `GET ${path} -> HTTP ${r.status}`); return null }
  try { const data = unwrap<T>(r.json); note(true, `${label}`); return data } catch (e) { note(false, `GET ${path}: ${(e as BackendError).message}`); return null }
}

const me = await read<{ userName?: string, roleCode?: string, commander?: boolean }>('/auth/currentUser', 'GET /auth/currentUser')
if (me) console.log(`     signed in as ${me.userName ?? '?'} (role ${me.roleCode ?? '?'}, commander ${String(me.commander)})`)

const cfg = await read<any>('/globalConfig', 'GET /globalConfig')
if (cfg) show('raw globalConfig', cfg)
if (cfg) { try { const s = strategyFromBackend(cfg); note(true, `strategy maps: ${s.workStart}-${s.workEnd}, buffer ${s.taskBufferDays}, threshold ${s.nodeOverdueDays}`) } catch (e) { note(false, `strategy does not map: ${(e as Error).message}`) } }
else void DEFAULT_STRATEGY

const sats = await read<BackendSatellite[]>('/satellite/all', 'GET /satellite/all')
if (sats) {
  let mapped = 0
  for (const s of sats) { try { satelliteFromBackend(s); mapped++ } catch (e) { note(false, `satellite ${s?.id}: ${(e as Error).message}`) } }
  note(mapped === sats.length, `${mapped}/${sats.length} satellites map`)
  show('first two satellites', sats.slice(0, 2))
  const both = sats.filter(s => s.code && s.satCode && s.code !== s.satCode).length
  console.log(`     satellites where code differs from satCode: ${both} (this decides which one becomes the task-ID prefix)`)
}

const groups = await read<Array<{ satId: string, tasks: BackendTask[] }>>('/task/list', 'GET /task/list')
if (groups) {
  const tasks = groups.flatMap(g => g.tasks ?? [])
  let mapped = 0
  for (const t of tasks) { try { taskFromBackend(t, DEFAULT_STRATEGY); mapped++ } catch (e) { note(false, `task ${t?.id}: ${(e as Error).message}`) } }
  note(mapped === tasks.length, `${mapped}/${tasks.length} tasks map`)
  // The undocumented fields: which wording the states use, whether this app understands it, and what the prerequisites look like.
  const states = [...new Set(tasks.map(t => (t as { state?: unknown }).state))]
  console.log(`     task states seen: ${JSON.stringify(states)}`)
  for (const state of states) {
    const status = executionStatusFromBackend(state)
    const waiting = isWaitingState(state)
    note(status !== null || waiting, `state ${JSON.stringify(state)} -> ${status ?? (waiting ? 'waiting (no change)' : 'NOT UNDERSTOOD by the app: tell me this wording')}`)
  }
  const withPreds = tasks.filter(t => (t as { predecessorTasks?: unknown }).predecessorTasks !== undefined)
  console.log(`     tasks sending predecessorTasks: ${withPreds.length}/${tasks.length}; first non-empty: ${JSON.stringify(withPreds.map(t => (t as { predecessorTasks?: unknown }).predecessorTasks).find(p => Array.isArray(p) && p.length))}`)
  for (const t of withPreds) { if (predecessorIdsFromBackend((t as { predecessorTasks?: unknown }).predecessorTasks) === null) note(false, `task ${t.id}: predecessorTasks is not a list`) }
  console.log(`     tasks with a start date: ${tasks.filter(t => t.startDate).length}; with predecessorTaskIds in the response: ${tasks.filter(t => 'predecessorTaskIds' in (t as object)).length} (the front end needs this to draw arrows)`)
  show('first task (raw)', tasks[0])
  show('a task with a start date (raw)', tasks.find(t => t.startDate))
  console.log(`     fields seen on a task: ${tasks[0] ? Object.keys(tasks[0]).join(', ') : '(no tasks)'}`)
}

// The tree is per satellite. Without `satId` the real server answers HTTP 202 with { code: 400, msg: "卫星ID不能为空" } (satellite ID
// cannot be empty), and for a satellite with no `serviceAddress` it says { code: 400, msg: "型号服务器地址未配置" } (model server address
// not configured): the tree seems to come from each satellite's own model server. So try the satellites that have an address first,
// then a few others, and report each answer. Nothing here is a problem of the app: it is what the backend has configured.
const candidates = [...(sats ?? [])].sort((x, y) => Number(!!(y as { serviceAddress?: unknown }).serviceAddress) - Number(!!(x as { serviceAddress?: unknown }).serviceAddress)).slice(0, 8)
console.log(`     satellites with a serviceAddress: ${(sats ?? []).filter(x => (x as { serviceAddress?: unknown }).serviceAddress).length}/${(sats ?? []).length}`)
let treeWorked = false
for (const sat of candidates) {
  const r = await call('GET', `/testSpecification/tree?satId=${encodeURIComponent(sat.id)}`)
  let outcome: string
  try {
    const tree = unwrap<any[]>(r.json)
    outcome = `${Array.isArray(tree) ? tree.length : 'not a list'} top-level nodes`
    if (Array.isArray(tree)) {
      treeWorked = true
      show('tree (raw, cut)', r.json)
      const count = (nodes: ReturnType<typeof specTreeFromBackend>): number => nodes.reduce((n, node) => n + (node.leaf ? 1 : 0) + count(node.children), 0)
      try { note(true, `GET /testSpecification/tree?satId=${sat.id} (${outcome}; ${count(specTreeFromBackend(tree))} test items the picker would offer)`) } catch (e) { note(false, `the tree does not map: ${(e as Error).message}`) }
    }
  } catch (e) { outcome = `refused: ${(e as Error).message}` }
  console.log(`     tree for satellite ${JSON.stringify(sat.id)} (serviceAddress ${JSON.stringify((sat as { serviceAddress?: unknown }).serviceAddress ?? null)}) -> HTTP ${r.status}, ${outcome}`)
  if (treeWorked) break
}
if (!treeWorked) console.log('     WARN no satellite returned a tree. For the backend team: the specification tree needs the satellite\'s model server address (serviceAddress) to be configured.')

console.log(`\nResponse codes seen in the envelope: ${[...codes].join(', ') || '(none)'}  (success is assumed to be 0 or 200)`)
if (!devToken) await call('POST', '/auth/logout')
if (problems.length) { console.error(`\n${problems.length} problem(s) found.`); process.exit(1) }
console.log('\nEverything read matches the adapter layer.')
