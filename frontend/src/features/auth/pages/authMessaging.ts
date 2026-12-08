import type { StatusResponse } from '@/shared/types/api'

/**
 * Auth/email copy shared by the public and profile surfaces.
 *
 * The backend is the only source of truth about delivery: an accepted
 * verification request means the message was queued, not that it arrived. The
 * UI repeats the response message and never upgrades it to "sent".
 */
export function verificationRequestMessage(response: StatusResponse): string {
  const detail = response.message?.trim()
  if (!detail) return 'Verification email requested. Check your inbox once delivery completes.'
  return `${detail.replace(/\.+$/, '')}. Check your inbox once delivery completes.`
}

export function passwordResetRequestMessage(response: StatusResponse): string {
  const detail = response.message?.trim()
  if (detail) return detail
  return 'If an account exists for that address, a reset link is on its way. The response is the same for every address.'
}

/** Registration does not send verification mail by itself; it is requested from the profile. */
export function signInNotice(notice: unknown): string | null {
  if (notice === 'password-changed') return 'Password changed. Sign in with your new password.'
  if (notice === 'registered') {
    return 'Account created. If this deployment requires verification, request a confirmation link from your profile.'
  }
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
