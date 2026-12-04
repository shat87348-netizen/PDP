export default defineEventHandler(event => respond(event, () => getTask(getMockStore(), getRouterParam(event, 'id', { decode: true }) ?? '')))
