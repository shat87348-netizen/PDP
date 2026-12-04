import { parseSatelliteCatalog } from '../../app/utils/planning/satellites.ts'
import { getMockStore } from '../utils/mockStore.ts'
import { listSatellites } from '../utils/mockApi.ts'

// Satellite catalog. Proxies NUXT_SATELLITES_API_URL when set (validated), otherwise serves the simulated catalog.
export default defineEventHandler(async (event) => {
  const { satellitesApiUrl } = useRuntimeConfig()
  if (!satellitesApiUrl) return respond(event, () => listSatellites(getMockStore()))
  let payload: unknown
  try {
    payload = await $fetch(satellitesApiUrl, { timeout: 8000 })
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'The satellite service is unreachable' })
  }
  try {
    return parseSatelliteCatalog(payload)
  } catch (error) {
    throw createError({ statusCode: 502, statusMessage: error instanceof Error ? error.message : 'Invalid satellite catalog' })
  }
})
