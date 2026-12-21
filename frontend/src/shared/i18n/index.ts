import { createI18n } from 'vue-i18n'
import en from './en'
import ru from './ru'

/**
 * Application localization (brief §8).
 *
 * One Vue I18n instance in Composition API mode. The saved explicit choice is
 * resolved before the first render; otherwise the first supported language in
 * navigator.languages wins, else English. Removing storage never breaks the
 * app — the in-memory locale is authoritative.
 */
export const SUPPORTED_LOCALES = ['en', 'ru'] as const
export type AppLocale = (typeof SUPPORTED_LOCALES)[number]
export const STORAGE_KEY = 'actfb.locale'

export function isSupportedLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value)
}

function readSavedLocale(): AppLocale | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    return isSupportedLocale(saved) ? saved : null
  } catch {
    return null
  }
}

function firstSupportedBrowserLocale(): AppLocale | null {
  if (typeof navigator === 'undefined') return null
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0]
    if (isSupportedLocale(base)) return base
  }
  return null
}

export function resolveInitialLocale(): AppLocale {
  return readSavedLocale() ?? firstSupportedBrowserLocale() ?? 'en'
}

/**
 * Russian plural selection (brief §8.5).
 *
 * vue-i18n's built-in fallback only understands `1 | other`, so a Russian
 * message with three variants would never select the first one. The catalogs
 * store the variants as `one | few | many`; map the real Intl category onto
 * that position. Zero is a "many" case in Russian ("0 баллов").
 */
const RU_PLURAL_POSITION: Record<Intl.LDMLPluralRule, number> = {
  zero: 2,
  one: 0,
  two: 1,
  few: 1,
  many: 2,
  other: 2,
}

let ruCategoryOf: Intl.PluralRules | null = null
try {
  ruCategoryOf = typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function'
    ? new Intl.PluralRules('ru')
    : null
} catch {
  ruCategoryOf = null
}

function ruPluralPosition(choice: number, choicesLength: number): number {
  const value = Math.abs(choice)
  // A two-variant message is the generic one|other shape.
  if (choicesLength === 2) return value === 1 ? 0 : 1
  const category = ruCategoryOf
    ? (ruCategoryOf.select(value) as Intl.LDMLPluralRule)
    : fallbackRuCategory(value)
  const position = RU_PLURAL_POSITION[category] ?? 2
  return Math.min(position, choicesLength - 1)
}

/** Same thresholds as Intl, for engines without PluralRules. */
function fallbackRuCategory(value: number): Intl.LDMLPluralRule {
  if (!Number.isInteger(value)) return 'other'
  const mod10 = value % 10
  const mod100 = value % 100
  if (value === 0) return 'many'
  if (mod10 === 1 && mod100 !== 11) return 'one'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few'
  return 'many'
}

export const i18n = createI18n({
  legacy: false,
  locale: resolveInitialLocale(),
  fallbackLocale: 'en',
  messages: { en, ru },
  pluralRules: { ru: ruPluralPosition },
})

export function currentLocale(): AppLocale {
  const locale = i18n.global.locale.value
  return isSupportedLocale(locale) ? locale : 'en'
}

/** Persists and applies a locale without a reload, remount or lost draft. */
export function setLocale(locale: AppLocale): void {
  i18n.global.locale.value = locale
  try {
    window.localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    // Unavailable storage keeps the in-memory choice only.
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale
  }
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = currentLocale()
}

/** Translate outside setup() (router guards, helpers, clipboard feedback). */
export function translate(key: string, params?: Record<string, unknown>): string {
  return i18n.global.t(key, params ?? {})
}
