// The run ID contains ':' and '|' (for example execution:2026-11-12:A-1|A-2); clients must URL-encode it.
export default defineEventHandler(async (event) => {
  const input = await readBody(event).catch(() => undefined)
  return respond(event, () => postCommand(getMockStore(), getRouterParam(event, 'runId', { decode: true }) ?? '', input))
})
