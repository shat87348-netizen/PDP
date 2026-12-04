// Run:  BACKEND_TOKEN=dev SAT_ID=test npm run probe:writes            (safe steps only)
//       BACKEND_TOKEN=dev SAT_ID=test npm run probe:writes -- --with-control --with-strategy
//
// A live test of the calls that WRITE, to run together with the backend team. It creates two tasks named "__probe__ ..." on one
// satellite, walks them through create / update / schedule / prerequisites / positions / unschedule, and ALWAYS deletes them at
// the end (even after a failure). It prints every request and answer and ends with a table of what each open question turned
// out to be. The token is never printed.
//
// Two groups of steps change more than the probe tasks, so they only run when asked for:
//   --with-control   PUT /task/control (Start, Pause, Start, Stop) on a probe task. The backend may pass this on to the satellite's
//                    model server: only use it when the backend team is ready for that.
//   --with-strategy  POST /globalConfig with the app's defaults. This is the shared configuration (it is all null today).
// Nothing runs until you press Enter (or pass --yes).
import { createInterface } from 'node:readline/promises'
import { explainNetworkError, preflight } from './netcheck.ts'

const base = (process.env.BACKEND_URL ?? 'http://10.0.0.2:8050').replace(/\/+$/, '')
const token = process.env.BACKEND_TOKEN
const satId = process.env.SAT_ID ?? 'test'
const withControl = process.argv.includes('--with-control')
const withStrategy = process.argv.includes('--with-strategy')
const assumeYes = process.argv.includes('--yes')
if (!token) { console.error('Set BACKEND_TOKEN (for example dev). Nothing was sent.'); process.exit(2) }

interface Answer { status: number, json: any, ms: number }
const clip = (value: unknown, n = 420) => { const s = typeof value === 'string' ? value : JSON.stringify(value); return s && s.length > n ? `${s.slice(0, n)}… (${s.length - n} more)` : s }
async function call(method: string, path: string, body?: unknown): Promise<Answer> {
  const started = Date.now()
  console.log(`     > ${method} ${path}${body === undefined ? '' : `  ${clip(body)}`}`)
  const response = await fetch(`${base}${path}`, {
    method, signal: AbortSignal.timeout(45_000),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), token: token! },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  const answer = { status: response.status, json, ms: Date.now() - started }
  console.log(`     < HTTP ${answer.status} in ${answer.ms} ms  ${json !== null ? clip(JSON.stringify(json)) : text ? clip(text) : '(empty body)'}`)
  return answer
}

// What each question turned out to be, for the report at the end.
const findings: Array<[question: string, observed: string]> = []
const note = (question: string, observed: string) => { findings.push([question, observed]); console.log(`     => ${question}: ${observed}`) }
let failures = 0
const check = (ok: boolean, text: string) => { console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${text}`); if (!ok) failures++; return ok }
const okCode = (a: Answer) => a.status === 200 && a.json && typeof a.json === 'object' && [0, 200].includes(a.json.code)
const describe = (a: Answer) => `HTTP ${a.status}, code ${a.json?.code ?? '-'}${a.json?.msg ? `, "${a.json.msg}"` : ''}`

const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '')
const created: string[] = []
const listTasks = async (): Promise<any[]> => {
  const a = await call('GET', '/task/list')
  return (a.json?.data ?? []).flatMap((g: any) => (g.tasks ?? []).map((t: any) => ({ ...t, satId: t.satId ?? g.satId })))
}

async function main() {
  console.log(`\nBackend: ${base}   satellite: ${JSON.stringify(satId)}   control: ${withControl ? 'ON' : 'off'}   strategy: ${withStrategy ? 'ON' : 'off'}\n`)
  if (!(await preflight(base, token))) { failures++; return } // nothing is sent when the backend cannot be reached
  if (!assumeYes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await rl.question(`This creates two "__probe__" tasks on satellite ${JSON.stringify(satId)} and deletes them at the end. Press Enter to start (Ctrl+C to cancel) `)
    rl.close()
    void answer
  }

  console.log('\n[1] Create a task without an id')
  const make = await call('POST', '/task/save', { satId, name: `__probe__ A ${stamp}`, testItemId: null, startDate: null, duration: 2, predecessorTaskIds: [] })
  check(okCode(make), `the save was accepted (${describe(make)})`)
  note('Success code of a save', make.json ? `code ${make.json.code}, msg "${make.json.msg ?? ''}"` : 'no JSON body')
  const returned = make.json?.data
  let idA: string | null = typeof returned === 'string' ? returned : returned?.id ? String(returned.id) : null
  note('Does a save without an id create a task, and what does it return?', returned == null ? 'data is empty' : typeof returned === 'string' ? `data is just the new id (${returned})` : `data is a task object with id ${idA ?? '(no id!)'}`)
  if (!idA) {
    const found = (await listTasks()).find(t => t.name === `__probe__ A ${stamp}`)
    idA = found?.id ?? null
    check(!!idA, 'the new task can be found in /task/list by its name')
  }
  if (!idA) { console.log('\nCannot go on without a task id.'); return }
  created.push(idA)

  console.log('\n[2] Read it back')
  const afterCreate = (await listTasks()).find(t => t.id === idA)
  check(!!afterCreate, 'it is in /task/list')
  if (afterCreate) {
    check(afterCreate.name === `__probe__ A ${stamp}` && Number(afterCreate.duration) === 2 && afterCreate.satId === satId, `name, duration (2) and satellite are as sent (${clip({ name: afterCreate.name, duration: afterCreate.duration, satId: afterCreate.satId })})`)
    note('State of a brand-new task', JSON.stringify(afterCreate.state))
    note('startDate of a new task with none', JSON.stringify(afterCreate.startDate ?? null))
  }

  console.log('\n[3] Update it (same id)')
  const update = await call('POST', '/task/save', { id: idA, satId, name: `__probe__ A2 ${stamp}`, testItemId: null, startDate: null, duration: 3, predecessorTaskIds: [] })
  check(okCode(update), `the update was accepted (${describe(update)})`)
  const afterUpdate = (await listTasks()).filter(t => String(t.name).startsWith('__probe__ A') && String(t.name).endsWith(stamp))
  check(afterUpdate.length === 1 && afterUpdate[0].id === idA, `it updated in place, no duplicate (${afterUpdate.length} task(s) with the probe name)`)
  check(afterUpdate[0]?.name === `__probe__ A2 ${stamp}` && Number(afterUpdate[0]?.duration) === 3, `name and duration changed (${clip({ name: afterUpdate[0]?.name, duration: afterUpdate[0]?.duration })})`)
  note('Is duration in hours? (the app sends hours)', 'the backend stored 3 for "3"; what the backend does with it (hours or days) is a question for the backend team')

  console.log('\n[4] Schedule and unschedule')
  const schedule = await call('POST', `/task/${idA}/schedule`, { startDate: '2026-11-23' })
  check(okCode(schedule), `schedule accepted (${describe(schedule)})`)
  const scheduled = (await listTasks()).find(t => t.id === idA)
  check(String(scheduled?.startDate ?? '').slice(0, 10) === '2026-11-23', `startDate is 2026-11-23 in the list (${JSON.stringify(scheduled?.startDate)})`)
  note('State after scheduling', JSON.stringify(scheduled?.state))
  const unschedule = await call('POST', `/task/${idA}/unschedule`)
  check(okCode(unschedule), `unschedule accepted (${describe(unschedule)})`)
  const unscheduled = (await listTasks()).find(t => t.id === idA)
  check((unscheduled?.startDate ?? null) === null, `startDate is empty again (${JSON.stringify(unscheduled?.startDate)})`)

  console.log('\n[5] Prerequisites: a second task, and A depends on it')
  const makeB = await call('POST', '/task/save', { satId, name: `__probe__ B ${stamp}`, testItemId: null, startDate: null, duration: 1, predecessorTaskIds: [] })
  const bReturned = makeB.json?.data
  let idB: string | null = typeof bReturned === 'string' ? bReturned : bReturned?.id ? String(bReturned.id) : null
  if (!idB) idB = (await listTasks()).find(t => t.name === `__probe__ B ${stamp}`)?.id ?? null
  if (idB) created.push(idB)
  if (check(!!idB, 'the second task exists')) {
    const link = await call('POST', '/task/save', { id: idA, satId, name: `__probe__ A2 ${stamp}`, testItemId: null, startDate: null, duration: 3, predecessorTaskIds: [idB] })
    check(okCode(link), `saving a prerequisite was accepted (${describe(link)})`)
    const linked = (await listTasks()).find(t => t.id === idA)
    const shape = linked?.predecessorTasks
    note('Shape of predecessorTasks when not empty', shape === undefined ? 'the field is missing' : clip(shape))
    check(Array.isArray(shape) && shape.some((p: any) => (typeof p === 'string' ? p : p?.id ?? p?.taskId) === idB), 'predecessorTasks lists the prerequisite')
    const dependentDelete = await call('DELETE', `/task/${idB}`)
    note('Deleting a task that another task depends on', describe(dependentDelete))
    const stillThere = (await listTasks()).some(t => t.id === idB)
    if (dependentDelete.json?.code === 200 && !stillThere) created.splice(created.indexOf(idB), 1)
  }

  console.log('\n[6] Positions')
  const none = await call('GET', `/task/position?taskId=${idA}&moduleType=TaskMonitor`)
  note('A task with no saved position', describe(none) + (none.json?.data === null ? ' (data is null)' : `, data ${clip(none.json?.data)}`))
  const save = await call('POST', '/task/position/save', { taskId: idA, moduleType: 'TaskManage', x: 20780.5, y: 40 })
  check(okCode(save), `position save accepted (${describe(save)})`)
  const read = await call('GET', `/task/position?taskId=${idA}&moduleType=TaskManage`)
  check(read.json?.data?.x === 20780.5 && read.json?.data?.y === 40, `x and y read back unchanged (${clip(read.json?.data)})`)
  note('Is a fractional x kept (the app sends a fractional day)?', `sent 20780.5, read back ${JSON.stringify(read.json?.data?.x)}`)
  const saveMonitor = await call('POST', '/task/position/save', { taskId: idA, moduleType: 'TaskMonitor', x: 0, y: 51 })
  check(okCode(saveMonitor), `monitor position save accepted (${describe(saveMonitor)})`)
  const clear = await call('POST', '/task/position/save', { taskId: idA, moduleType: 'TaskManage', x: -1, y: 0 })
  const afterClear = await call('GET', `/task/position?taskId=${idA}&moduleType=TaskManage`)
  note('Clearing a position (the app saves x = -1; the backend cannot delete)', `save ${describe(clear)}, then read back ${clip(afterClear.json?.data)}`)

  if (withControl) {
    console.log('\n[7] Control (--with-control)')
    for (const controlType of ['Start', 'Pause', 'Start', 'Stop']) {
      const c = await call('PUT', '/task/control', { taskId: idA, satId, controlType })
      const state = (await listTasks()).find(t => t.id === idA)?.state
      note(`Control ${controlType}`, `${describe(c)}; the task's state is now ${JSON.stringify(state)}`)
    }
    const again = await call('PUT', '/task/control', { taskId: idA, satId, controlType: 'Start' })
    note('Start after Stop', describe(again))
  } else console.log('\n[7] Control: skipped (add --with-control when the backend team is ready for it)')

  if (withStrategy) {
    console.log('\n[8] Strategy (--with-strategy)')
    const before = await call('GET', '/globalConfig')
    const saveCfg = await call('POST', '/globalConfig', { nodeOverdue: 3, taskBuffer: 1, skipHolidays: true, workStartTime: '09:00:00', workEndTime: '18:00:00' })
    check(okCode(saveCfg), `the save was accepted (${describe(saveCfg)})`)
    const after = await call('GET', '/globalConfig')
    note('Saving the strategy without an id', `before: ${clip(before.json?.data)}  after: ${clip(after.json?.data)}`)
  } else console.log('\n[8] Strategy: skipped (add --with-strategy: it changes the shared configuration)')
}

try { await main() } catch (error) { failures++; console.error('\nStopped by an error:', explainNetworkError(error, base)) } finally {
  console.log('\n[cleanup] Deleting the probe tasks')
  for (const id of [...created]) { // the task that has a prerequisite first, then its prerequisite
    try {
      const a = await call('DELETE', `/task/${id}`)
      const gone = !(await listTasks()).some(t => t.id === id)
      check(a.json?.code === 200 && gone, `${id} deleted and gone from the list (${describe(a)})`)
    } catch (error) { failures++; console.error(`Could not delete ${id}: ${explainNetworkError(error, base)} -- delete it by hand`) }
  }
  console.log('\n================ What the backend does (for the backend team) ================')
  for (const [question, observed] of findings) console.log(`- ${question}\n    ${observed}`)
  console.log(`\n${failures ? `${failures} check(s) FAILED.` : 'All checks passed.'}`)
  process.exitCode = failures ? 1 : 0
}
