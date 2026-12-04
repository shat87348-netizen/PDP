export default defineEventHandler(event => respond(event, () => listTasks(getMockStore(), getQuery(event))))
