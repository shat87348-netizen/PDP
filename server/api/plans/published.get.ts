export default defineEventHandler(event => respond(event, () => getPublishedPlan(getMockStore())))
