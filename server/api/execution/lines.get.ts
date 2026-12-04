export default defineEventHandler(event => respond(event, () => listLines(getMockStore())))
