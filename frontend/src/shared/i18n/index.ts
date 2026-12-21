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

export const i18n = createI18n({
  legacy: false,
  locale: resolveInitialLocale(),
  fallbackLocale: 'en',
  messages: { en, ru },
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
