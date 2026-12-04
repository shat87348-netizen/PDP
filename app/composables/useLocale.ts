import { DEFAULT_LOCALE, LOCALES, isLocaleCode, translate, type LocaleCode, type Params } from '~/i18n/translate'
import { en as uiEn, es as uiEs, zh_cn as uiZh } from '@nuxt/ui/locale'
import { zh } from '~/i18n/zh'
import { es } from '~/i18n/es'

const CATALOGS = { zh, es }
const UI_LOCALES = { en: uiEn, zh: uiZh, es: uiEs }

/** The display language (kept in a cookie so the server renders the same language) and the `t` function. */
export function useLocale() {
  const cookie = useCookie<LocaleCode>('locale', { default: () => DEFAULT_LOCALE, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const locale = computed<LocaleCode>({
    get: () => (isLocaleCode(cookie.value) ? cookie.value : DEFAULT_LOCALE),
    set: (value) => { cookie.value = isLocaleCode(value) ? value : DEFAULT_LOCALE }
  })
  // Task IDs that end up in a sentence are shown as the task's name.
  const planning = useState<{ tasks: Array<{ id: string, name: string }> } | undefined>('planning')
  const t = (key: string, params?: Params) => {
    const text = translate(CATALOGS, locale.value, key, params)
    return planning.value?.tasks.length ? nameTasksIn(text, planning.value.tasks) : text
  }
  const htmlLang = computed(() => LOCALES.find(l => l.code === locale.value)!.htmlLang)
  /** Nuxt UI's own built-in texts (calendar, empty states, ...) in the same language. */
  const uiLocale = computed(() => UI_LOCALES[locale.value])
  const intl = computed(() => LOCALES.find(l => l.code === locale.value)!.intl)
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  /** Weekday name for 0 = Sunday .. 6 = Saturday. */
  const weekday = (index: number) => t(WEEKDAYS[index]!)
  /** A one-character weekday for narrow columns. */
  const weekdayShort = (index: number) => locale.value === 'es' ? 'DLMXJVS'[index]! : locale.value === 'zh' ? weekday(index).slice(-1) : weekday(index).slice(0, 1)
  /** A plain date ("2026-11-16") written for the language, never shifted by the time zone. */
  const dateText = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString(intl.value, { timeZone: 'UTC', ...options })
  /** A moment (ISO timestamp) in the viewer's time zone, written for the language. */
  const dateTime = (iso: string | number) => new Date(iso).toLocaleString(intl.value)
  return { locale, locales: LOCALES, t, htmlLang, uiLocale, intl, weekday, weekdayShort, dateText, dateTime }
}
