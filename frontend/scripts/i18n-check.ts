/**
 * i18n parity gate (brief §8, "Gates"): fails on missing keys, empty values,
 * placeholder mismatches, plural-variant mismatches, and non-allowlisted
 * identical EN/RU strings. Run with `bun scripts/i18n-check.ts`.
 */
import en from '../src/shared/i18n/en'
import ru from '../src/shared/i18n/ru'

type Tree = Record<string, unknown>

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') {
      for (const [child, childValue] of flatten(value as Tree, path)) out.set(child, childValue)
    } else if (typeof value === 'string') {
      out.set(path, value)
    }
  }
  return out
}

function placeholders(message: string): string[] {
  return [...new Set([...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort()
}

/** Minimal plural variant count per language (vue-i18n `|` forms). */
const MIN_PLURAL_VARIANTS: Record<string, number> = { en: 2, ru: 3 }

/** Terms, units and product names that legitimately read the same in both languages. */
const IDENTICAL_ALLOWLIST = new Set([
  'common.languages.en',
  'common.languages.ru',
  'common.pointsShort',
  'common.secondsShort',
  'common.minutesShort',
  'common.hoursShort',
  'submissions.firstBlood',
  'scoreboard.firstBlood',
  'scoreboard.noScore',
  'specialized.pentest',
  'specialized.attackDefense',
])

const enFlat = flatten(en as Tree)
const ruFlat = flatten(ru as Tree)
const problems: string[] = []

for (const key of enFlat.keys()) {
  if (!ruFlat.has(key)) problems.push(`missing in ru: ${key}`)
}
for (const key of ruFlat.keys()) {
  if (!enFlat.has(key)) problems.push(`missing in en: ${key}`)
}

for (const [key, enMessage] of enFlat) {
  const ruMessage = ruFlat.get(key)
  if (ruMessage === undefined) continue
  if (!enMessage.trim()) problems.push(`empty en value: ${key}`)
  if (!ruMessage.trim()) problems.push(`empty ru value: ${key}`)

  const enParams = placeholders(enMessage).join(',')
  const ruParams = placeholders(ruMessage).join(',')
  if (enParams !== ruParams) {
    problems.push(`placeholder mismatch at ${key}: en[${enParams}] ru[${ruParams}]`)
  }

  for (const [locale, message] of [['en', enMessage], ['ru', ruMessage]] as const) {
    const variants = message.split('|').length
    if (variants > 1 && variants < (MIN_PLURAL_VARIANTS[locale] ?? 2)) {
      problems.push(`too few plural variants at ${key} (${locale}): ${variants}`)
    }
    if (variants > 1 && !message.includes('{count}')) {
      problems.push(`plural message without {count} at ${key} (${locale})`)
    }
  }

  if (enMessage === ruMessage && !IDENTICAL_ALLOWLIST.has(key)) {
    problems.push(`identical EN/RU text at ${key} (add to the allowlist only for terms, units or product names)`)
  }
}

const keys = enFlat.size
if (problems.length > 0) {
  console.error(`i18n check failed (${problems.length} problems, ${keys} keys):`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(`i18n check passed: ${keys} keys, EN/RU parity, placeholders and plural variants aligned.`)
