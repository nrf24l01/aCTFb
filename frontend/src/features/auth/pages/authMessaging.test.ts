import { describe, expect, it } from 'vitest'
import {
  passwordResetRequestMessage,
  safeRedirectPath,
  signInNotice,
  verificationRequestMessage,
} from './authMessaging'

describe('auth messaging', () => {
  it('repeats the real verification response instead of claiming delivery', () => {
    const message = verificationRequestMessage({ status: 'accepted', message: 'Verification email queued' })
    expect(message).toContain('Verification email queued')
    expect(message).toContain('once delivery completes')
    expect(message.toLowerCase()).not.toContain('sent')
  })

  it('uses neutral wording when the verification response has no message', () => {
    const message = verificationRequestMessage({ status: 'accepted' })
    expect(message).toBe('Verification email requested. Check your inbox once delivery completes.')
    expect(message.toLowerCase()).not.toContain('sent')
  })

  it('keeps the password reset response anti-enumerating', () => {
    expect(passwordResetRequestMessage({ status: 'accepted' })).toBe(
      'If an account exists for that address, a reset link is on its way. The response is the same for every address.',
    )
    expect(
      passwordResetRequestMessage({
        status: 'accepted',
        message: 'If the account exists, a password reset email has been sent.',
      }),
    ).toBe('If the account exists, a password reset email has been sent.')
  })

  it('never claims a registration email was sent', () => {
    const notice = signInNotice('registered')
    expect(notice).toContain('request a confirmation link from your profile')
    expect(notice?.toLowerCase()).not.toContain('check your inbox')
    expect(signInNotice('password-changed')).toBe('Password changed. Sign in with your new password.')
    expect(signInNotice('unknown')).toBeNull()
    expect(signInNotice(undefined)).toBeNull()
  })
})

describe('safe redirect path', () => {
  it('keeps same-origin absolute paths', () => {
    expect(safeRedirectPath('/boards')).toBe('/boards')
    expect(safeRedirectPath('/boards/demo?tab=tasks')).toBe('/boards/demo?tab=tasks')
  })

  it('rejects protocol-relative, absolute and non-string values', () => {
    expect(safeRedirectPath('//evil.example')).toBe('/boards')
    expect(safeRedirectPath('/\\evil.example')).toBe('/boards')
    expect(safeRedirectPath('https://evil.example')).toBe('/boards')
    expect(safeRedirectPath('javascript:alert(1)')).toBe('/boards')
    expect(safeRedirectPath('boards')).toBe('/boards')
    expect(safeRedirectPath(null)).toBe('/boards')
    expect(safeRedirectPath(undefined)).toBe('/boards')
    expect(safeRedirectPath(['/boards'])).toBe('/boards')
  })
})
