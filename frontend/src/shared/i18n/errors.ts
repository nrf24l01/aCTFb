import { isNetworkError } from '@/shared/api/errors'
import { translate } from './index'

/**
 * Localized, code-driven API error text (§8.6): map the stable error code to a
 * catalog message, never parse or expose raw English server text. Unknown
 * codes fall back to a localized generic message with the trace id as a safe
 * support reference when one exists.
 */
export function translateApiError(error: unknown): string {
  const fallback = translate('errors.unknown')
  if (error === null || error === undefined) return fallback
  if (isNetworkError(error)) return translate('errors.network')
  const record = error as { code?: unknown; traceId?: unknown; status?: unknown }
  const code = typeof record.code === 'string' ? record.code : undefined
  if (code) {
    const key = `errors.codes.${code}`
    const message = translate(key)
    // vue-i18n returns the key path on a miss; treat that as unknown.
    if (message && message !== key) {
      return appendReference(message, record.traceId)
    }
  }
  if (record.status === 401) return translate('errors.unauthorized')
  if (record.status === 403) return translate('errors.forbidden')
  if (record.status === 404) return translate('errors.notFound')
  if (record.status === 429) return translate('errors.rateLimited')
  return appendReference(fallback, record.traceId)
}

function appendReference(message: string, traceId: unknown): string {
  if (typeof traceId !== 'string' || traceId.length === 0) return message
  return `${message} ${translate('errors.supportReference', { reference: traceId })}`
}
