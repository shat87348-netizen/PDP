// Applies the persisted theme and accent before the first render (server and client).
export default defineNuxtPlugin(() => {
  useColorTheme().apply()
})
