import { DEFAULT_ACCENT, DEFAULT_THEME, THEMES, isAccentName, isThemeName, themeColors, type AccentName, type ThemeName } from '~/utils/themes'

/** The look (Color / Black & white) and the accent color (green, blue or yellow), each kept in a cookie. Light/dark is `useColorMode`. */
export function useColorTheme() {
  const options = { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' as const }
  const themeCookie = useCookie<ThemeName>('color-theme', { default: () => DEFAULT_THEME, ...options })
  const accentCookie = useCookie<AccentName>('color-accent', { default: () => DEFAULT_ACCENT, ...options })
  const appConfig = useAppConfig()

  const theme = computed<ThemeName>({
    get: () => (isThemeName(themeCookie.value) ? themeCookie.value : DEFAULT_THEME),
    set: (value) => {
      themeCookie.value = isThemeName(value) ? value : DEFAULT_THEME
      apply()
    }
  })
  const accent = computed<AccentName>({
    get: () => (isAccentName(accentCookie.value) ? accentCookie.value : DEFAULT_ACCENT),
    set: (value) => {
      accentCookie.value = isAccentName(value) ? value : DEFAULT_ACCENT
      apply()
    }
  })

  /** Puts the chosen theme and accent into Nuxt UI's color roles. */
  function apply() {
    Object.assign(appConfig.ui.colors, themeColors(theme.value, accent.value))
  }

  return { theme, accent, themes: THEMES, apply }
}
