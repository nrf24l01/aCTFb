import { translate } from '@/shared/i18n'
import type { StatusResponse } from '@/shared/types/api'

/**
 * Auth/email copy shared by the public and profile surfaces.
 *
 * The backend is the only source of truth about delivery: an accepted
 * verification request means the message was queued, not that it arrived. The
 * UI repeats the response message and never upgrades it to "sent". The server
 * detail is data; only the surrounding sentence is translated.
 */
export function verificationRequestMessage(response: StatusResponse): string {
  const detail = response.message?.trim()
  if (!detail) return translate('auth.messages.verificationRequested')
  return translate('auth.messages.verificationWithDetail', { detail: detail.replace(/\.+$/, '') })
}

export function passwordResetRequestMessage(response: StatusResponse): string {
  const detail = response.message?.trim()
  if (detail) return detail
  return translate('auth.messages.resetRequestNeutral')
}

/** Registration does not send verification mail by itself; it is requested from the profile. */
export function signInNotice(notice: unknown): string | null {
  if (notice === 'password-changed') return translate('auth.messages.passwordChanged')
  if (notice === 'registered') return translate('auth.messages.accountCreated')
  return null
}

const FALLBACK_REDIRECT = '/boards'

/**
 * Only same-origin absolute paths are accepted. Protocol-relative (`//host`)
 * and backslash-normalised (`/\host`) values would leave the origin.
 */
export function safeRedirectPath(value: unknown): string {
  if (typeof value !== 'string') return FALLBACK_REDIRECT
  if (!value.startsWith('/')) return FALLBACK_REDIRECT
  if (value.startsWith('//') || value.startsWith('/\\')) return FALLBACK_REDIRECT
  if (value.includes('\\')) return FALLBACK_REDIRECT
  return value
}
