// Run: node scripts/check-i18n.ts
// The catalogs are keyed by the English text. This checks that Chinese and Spanish cover exactly the same texts, keep every
// {placeholder}, and that every text the screens ask for (t('...') in the source, plus the labels looked up by variable) exists.
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { DEFAULT_LOCALE, LOCALES, fill, isLocaleCode, translate } from '../app/i18n/translate.ts'
import { zh } from '../app/i18n/zh.ts'
import { es } from '../app/i18n/es.ts'
import { STATUS_META } from '../app/utils/planning/status.ts'
import { ACCENT_LABELS, THEMES } from '../app/utils/themes.ts'
import { MAIN_ROUTES } from '../app/utils/navigation.ts'

// ---- the pure core
assert.deepEqual(LOCALES.map(l => l.code), ['zh', 'en', 'es'])
assert.equal(isLocaleCode('es'), true)
assert.equal(isLocaleCode('fr'), false)
assert.equal(isLocaleCode('ja'), false, 'Japanese was replaced by Spanish')
assert.equal(DEFAULT_LOCALE, 'zh', 'Chinese is the default language')
assert.equal(isLocaleCode(undefined), false)
assert.equal(fill('Hi {name}, {n} left', { name: 'A', n: 2 }), 'Hi A, 2 left')
assert.equal(fill('Hi {name}', {}), 'Hi {name}', 'a missing value is left as written, not blanked')
assert.equal(fill('No params {x}'), 'No params {x}')
const cat = { zh: { 'Hello {name}': '你好 {name}' } }
assert.equal(translate(cat, 'en', 'Hello {name}', { name: 'A' }), 'Hello A')
assert.equal(translate(cat, 'zh', 'Hello {name}', { name: 'A' }), '你好 A')
assert.equal(translate(cat, 'es', 'Hello {name}', { name: 'A' }), 'Hello A', 'an untranslated text shows in English')
assert.equal(translate(cat, 'zh', 'Unknown', {}), 'Unknown')

// ---- the catalogs
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]!).sort()
const zhKeys = Object.keys(zh).sort()
assert.deepEqual(Object.keys(es).sort(), zhKeys, 'Chinese and Spanish must cover the same texts')
for (const [name, catalog] of [['zh', zh], ['es', es]] as const) {
  for (const [key, value] of Object.entries(catalog)) {
    assert.ok(value.trim(), `${name}: "${key}" is empty`)
    assert.deepEqual(placeholders(value), placeholders(key), `${name}: placeholders of "${key}" must match`)
  }
}

// ---- every text the screens ask for is there
const needed = new Set<string>()
for (const file of globSync('app/**/*.{vue,ts}')) {
  if (file.startsWith('app/i18n/')) continue
  const source = readFileSync(file, 'utf8')
  for (const m of source.matchAll(/(?<![\w.$])t\('((?:[^'\\]|\\.)*)'/g)) needed.add(m[1]!.replace(/\\'/g, "'"))
  if (file.startsWith('app/pages/')) for (const m of source.matchAll(/definePageMeta\(\{[^}]*?title: '([^']*)'/g)) needed.add(m[1]!)
}
for (const meta of Object.values(STATUS_META)) needed.add(meta.label)
for (const theme of Object.values(THEMES)) { needed.add(theme.label); needed.add(theme.description) }
for (const label of Object.values(ACCENT_LABELS)) needed.add(label)
for (const route of MAIN_ROUTES) needed.add(route.label)
assert.ok(needed.size > 100, `found only ${needed.size} texts: the scan is broken`)
const missing = [...needed].filter(key => !(key in zh))
assert.deepEqual(missing, [], `texts with no translation: ${missing.join(' | ')}`)

// ---- messages built inside the planning logic and the backend layer are found by their finished English sentence
const samples: string[] = []
const CONDITIONAL = [/after its milestone/, /still X1 time outside/]
samples.push(
  'T-1 finishes 2 day(s) after its milestone 2026-11-20.',
  'T-1 finishes 2 day(s) after its milestone 2026-11-20, reaching the 3-day threshold.',
  'T-1 still has time outside working hours. Move it back first.',
  'T-1, T-2 still have time outside working hours. Move them back first.'
)
const messageCall = /(?:PlanningError|BackendError)\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g
const issueText = /(?:title|detail):\s*(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g
for (const file of [...globSync('app/utils/**/*.ts'), ...globSync('app/composables/*.ts')]) {
  if (file.includes('apiMapping')) continue // developer-facing API errors, not shown in the screens
  const source = readFileSync(file, 'utf8')
  const pattern = file.endsWith('validate.ts') ? issueText : messageCall
  for (const m of source.matchAll(pattern)) {
    const text = m[2]!
    if (text.includes('`')) continue
    const sample = m[1] === '`' ? text.replace(/\$\{[^}]*\}/g, 'X1') : text
    if (/^[\w.-]+$/.test(sample) || sample.startsWith('${')) continue
    if (CONDITIONAL.some(re => re.test(sample))) continue // the wording depends on a condition: the finished sentences are listed below
    samples.push(sample)
  }
}
assert.ok(samples.length > 60, `found only ${samples.length} messages: the scan is broken`)
const catalogs = { zh, es }
const untranslated = new Set<string>()
for (const sample of samples) for (const locale of ['zh', 'es'] as const) if (translate(catalogs, locale, sample) === sample) untranslated.add(sample)
assert.deepEqual([...untranslated], [], `messages with no translation: ${[...untranslated].join(' | ')}`)

console.log(`All i18n checks passed (${needed.size} screen texts, ${samples.length} messages, ${zhKeys.length} translated)`)
