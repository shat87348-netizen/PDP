export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  modules: ['@nuxt/ui'],
  // The app runs on networks without internet access: icons come from the installed lucide set (built into the page where they
  // can be found in the source, otherwise served by this server), never from the public Iconify API.
  icon: { fallbackToApi: false, clientBundle: { scan: { globInclude: ['app/**/*.{vue,ts}'] } } },
  css: ['~/assets/css/main.css'],
  devtools: { enabled: true },
  devServer: { port: 3003 },
  runtimeConfig: {
    // Optional upstream satellite service (GET). Unset = built-in demo catalog.
    // Real backend (for example http://10.0.0.3:8050). Unset = the built-in simulation. Reached only through /backend/**.
    backendUrl: process.env.NUXT_BACKEND_URL ?? 'http://127.0.0.1:8050',
    // How long the proxy waits for the backend (ms). The real backend's first call after a quiet spell can take ~20 s.
    backendTimeoutMs: Number(process.env.NUXT_BACKEND_TIMEOUT_MS) || 30000,
    // Development only: when set (for example NUXT_BACKEND_DEV_TOKEN=dev) the proxy sends it as the `token` header and there is no
    // sign-in at all. Leave it empty in production.
    backendDevToken: process.env.NUXT_BACKEND_DEV_TOKEN ?? '',
    // Serves the local stand-in backend under /fake-backend (always on in development).
    fakeBackend: false,
    satellitesApiUrl: '',
    // Optional downstream feedback service (GET ?taskId=). Used only when NUXT_PUBLIC_FEEDBACK_LIVE=true.
    feedbackApiUrl: '',
    // true = the app signs in and reads satellites/strategy from the backend above; false = the built-in simulation, no sign-in.
    public: {
      feedbackLive: false, backendEnabled: process.env.NUXT_PUBLIC_BACKEND_ENABLED !== 'false', backendDevAuth: !!process.env.NUXT_BACKEND_DEV_TOKEN,
      // Debugging only (NUXT_BACKEND_DIRECT=true, together with the development token): the browser calls the backend itself, with
      // CORS, instead of going through /backend/**. Both values are then visible to the page, so never use it in production.
      backendDirectUrl: process.env.NUXT_BACKEND_DIRECT && process.env.NUXT_BACKEND_DEV_TOKEN ? (process.env.NUXT_BACKEND_URL ?? '') : '',
      backendDirectToken: process.env.NUXT_BACKEND_DIRECT && process.env.NUXT_BACKEND_DEV_TOKEN ? process.env.NUXT_BACKEND_DEV_TOKEN : ''
    }
  },
  typescript: { strict: true, typeCheck: false },
  colorMode: { preference: 'system', fallback: 'light' },
  ui: {
    // `tertiary` is added so the tri-color theme has three brand colors.
    theme: {
      colors: ['primary', 'secondary', 'tertiary', 'info', 'success', 'warning', 'error']
    }
  }
})
