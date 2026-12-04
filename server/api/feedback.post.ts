// The downstream execution system pushes a report here (simulated: it updates the in-memory plan).
export default defineEventHandler(async (event) => {
  const input = await readBody(event).catch(() => undefined)
  return respond(event, () => postFeedback(getMockStore(), input))
})
