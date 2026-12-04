/** The two looks: "Color" (the accent plus the other two colors) and "Black & white" (gray, only the accent keeps its color). */
export type ThemeName = 'tricolor' | 'mono'

/** The accent colors offered, as Nuxt UI's own palette names. */
export const ACCENTS = ['green', 'blue', 'yellow'] as const
export type AccentName = typeof ACCENTS[number]
export const DEFAULT_ACCENT: AccentName = 'green'
export const ACCENT_LABELS: Record<AccentName, string> = { green: 'Green', blue: 'Blue', yellow: 'Yellow' }

export interface ThemeColors {
  primary: string
  secondary: string
  tertiary: string
  info: string
  success: string
  warning: string
  error: string
  neutral: string
}

export interface ThemeDefinition {
  label: string
  description: string
}

export const DEFAULT_THEME: ThemeName = 'tricolor'

export const THEMES: Record<ThemeName, ThemeDefinition> = {
  tricolor: { label: 'Color', description: 'The accent color plus the other two' },
  mono: { label: 'Black & white', description: 'Gray surfaces; only the accent keeps its color' }
}

export const isThemeName = (value: unknown): value is ThemeName =>
  typeof value === 'string' && value in THEMES

export const isAccentName = (value: unknown): value is AccentName =>
  typeof value === 'string' && (ACCENTS as readonly string[]).includes(value)

/**
 * The Nuxt UI color roles for a theme and an accent. The accent is always the primary color (buttons, selections, arrows). In
 * "Color" the secondary and tertiary roles take the other two accents, so all three colors are in use. In "Black & white" every
 * other role, status colors included, is neutral.
 */
export function themeColors(theme: ThemeName, accent: AccentName): ThemeColors {
  if (theme === 'mono') {
    return { primary: accent, secondary: 'neutral', tertiary: 'neutral', info: 'neutral', success: 'neutral', warning: 'neutral', error: 'neutral', neutral: 'neutral' }
  }
  const i = ACCENTS.indexOf(accent)
  return {
    primary: accent, secondary: ACCENTS[(i + 1) % ACCENTS.length]!, tertiary: ACCENTS[(i + 2) % ACCENTS.length]!,
    info: 'sky', success: 'green', warning: 'orange', error: 'red', neutral: 'slate'
  }
}
