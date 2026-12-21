import { i18n } from '@/shared/i18n'

/**
 * Locale-aware display formatting (§8.4). Ranking order, tie-breaks and scores
 * never depend on the display locale; only presentation does.
 */
/** App locale → Intl locale. English keeps the established en-GB layout. */
function displayLocale(): string {
  const locale = i18n.global.locale.value
  return locale === 'ru' ? 'ru-RU' : 'en-GB'
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(displayLocale(), {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(date)
}

export function formatDateTimeLocal(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`
}

/** Convert a datetime-local value to an ISO UTC instant; null when empty. */
export function toIsoOrNull(value: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function formatPoints(points: number | null | undefined): string {
  if (points === null || points === undefined) return '—'
  return new Intl.NumberFormat(displayLocale()).format(points)
}

/**
 * Locale-aware plural via Intl.PluralRules. Prefer catalog messages with
 * `|` variants in components; this helper serves utilities that compose a
 * count with a localized noun.
 *
 * Legacy call sites pass a bare English noun pair; the object form is the
 * preferred locale-aware shape (ru needs one|few|many).
 */
export function plural(
  count: number,
  formsOrSingular: { one: string; few?: string; many?: string; other?: string } | string,
  pluralWord?: string,
): string {
  const formatted = new Intl.NumberFormat(displayLocale()).format(count)
  if (typeof formsOrSingular === 'string') {
    const word = count === 1 ? formsOrSingular : pluralWord ?? `${formsOrSingular}s`
    return `${formatted} ${word}`
  }
  const category = new Intl.PluralRules(displayLocale()).select(count)
  const form =
    (category === 'one' && formsOrSingular.one) ||
    (category === 'few' && formsOrSingular.few) ||
    (category === 'many' && formsOrSingular.many) ||
    formsOrSingular.other ||
    formsOrSingular.one
  return String(form).replaceAll('{count}', formatted)
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB']
  const value = new Intl.NumberFormat(displayLocale(), { maximumFractionDigits: 1 })
  let scaled = bytes
  let unit = -1
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024
    unit += 1
  }
  return `${value.format(scaled)} ${units[unit]}`
}

/** Human duration from seconds; locale-aware units. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '—'
  const safe = Math.round(seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.round((safe % 3600) / 60)
  if (hours > 0 && minutes > 0) return `${hours} h ${minutes} min`
  if (hours > 0) return `${hours} h`
  return `${minutes} min`
}
