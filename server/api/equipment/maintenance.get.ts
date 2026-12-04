export default defineEventHandler(event => respond(event, () => listMaintenance(getMockStore(), getQuery(event))))
