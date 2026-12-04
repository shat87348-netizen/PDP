export default defineEventHandler(event => respond(event, () => getCalendar(getMockStore())))
