import { DEFAULT_ACCENT, themeColors } from '~/utils/themes'

// Defaults = the Color theme with the green accent. The active theme and accent are applied at runtime by
// plugins/color-theme.ts and persisted in cookies (no flash on SSR).
export default defineAppConfig({
  ui: {
    colors: { ...themeColors('tricolor', DEFAULT_ACCENT) }
  }
})
