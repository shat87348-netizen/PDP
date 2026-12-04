// Simulation control (not part of the real API): restore the seed data, optionally with a fixed "today".
export default defineEventHandler(async (event) => {
  const input = await readBody(event).catch(() => undefined)
  return respond(event, () => {
    const { store, result } = resetMock(getMockStore(), input)
    resetMockStore(store.today)
    return result
  })
})
