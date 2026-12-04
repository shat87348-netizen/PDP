export default defineEventHandler(async (event) => {
  const input = await readBody(event).catch(() => undefined)
  return respond(event, () => postTask(getMockStore(), input))
})
