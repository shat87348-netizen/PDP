// Pure translation core. The English text is the key: an English string with no entry (or any text in English) shows as written,
// so screens can be translated step by step and nothing ever shows an empty label or a raw key.
export const LOCALES = [
  { code: 'zh', label: '中文', htmlLang: 'zh-CN', intl: 'zh-CN' },
  { code: 'en', label: 'English', htmlLang: 'en', intl: 'en-US' },
  { code: 'es', label: 'Español', htmlLang: 'es', intl: 'es-ES' }
] as const

export type LocaleCode = typeof LOCALES[number]['code']
export const DEFAULT_LOCALE: LocaleCode = 'zh'
export type Catalog = Readonly<Record<string, string>>
export type Params = Readonly<Record<string, string | number>>

export const isLocaleCode = (value: unknown): value is LocaleCode => LOCALES.some(l => l.code === value)

/** "Hello {name}" + { name: 'A' } -> "Hello A". A placeholder with no value is left as written. */
export function fill(text: string, params?: Params): string {
  return params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => name in params ? String(params[name]) : whole) : text
}

interface Pattern { re: RegExp, names: string[], value: string }
const patternCache = new WeakMap<Catalog, Pattern[]>()

/** Entries with {placeholders} as regular expressions, so a finished English sentence can still be found (longest first). */
function patternsOf(catalog: Catalog): Pattern[] {
  let found = patternCache.get(catalog)
  if (!found) {
    found = Object.keys(catalog).filter(key => /\{\w+\}/.test(key)).sort((a, b) => b.length - a.length).map((key) => {
      const names: string[] = []
      const source = key.split(/(\{\w+\})/).map((part) => {
        const m = /^\{(\w+)\}$/.exec(part)
        if (m) { names.push(m[1]!); return '([\\s\\S]+?)' }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      }).join('')
      return { re: new RegExp(`^${source}$`), names, value: catalog[key]! }
    })
    patternCache.set(catalog, found)
  }
  return found
}

/**
 * Translate a text. A key is looked up as written first. Then, when no values were passed, a finished English sentence such as
 * "Task T-1 does not exist" is matched against the entries that have placeholders ("Task {id} does not exist"), which is how
 * messages built deep inside the planning logic are shown in the chosen language. Anything unknown shows as written.
 */
export function translate(catalogs: Partial<Record<LocaleCode, Catalog>>, locale: LocaleCode, key: string, params?: Params): string {
  if (locale === 'en') return fill(key, params)
  const catalog = catalogs[locale]
  if (!catalog) return fill(key, params)
  const exact = catalog[key]
  if (exact !== undefined) return fill(exact, params)
  if (!params) {
    for (const pattern of patternsOf(catalog)) {
      const m = pattern.re.exec(key)
      if (!m) continue
      const values: Record<string, string> = {}
      pattern.names.forEach((name, i) => { const v = m[i + 1]!; values[name] = catalog[v] ?? v })
      return fill(pattern.value, values)
    }
  }
  return fill(key, params)
}
