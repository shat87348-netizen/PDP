export default defineEventHandler(async (event) => {
  const input = await readBody(event).catch(() => undefined)
  return respond(event, () => putRelations(getMockStore(), getRouterParam(event, 'id', { decode: true }) ?? '', input))
})
