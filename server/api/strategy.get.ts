export default defineEventHandler(event => respond(event, () => getStrategy(getMockStore())))
