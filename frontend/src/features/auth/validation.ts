import { translate } from '@/shared/i18n'

/**
 * Auth field validation copy. Messages are translated at call time, so the
 * active locale is respected and no string is captured at import (brief §8.3).
 */
export interface FieldProblems {
  [field: string]: string | undefined
}

export function validateUsername(value: string): string | undefined {
  if (value.length < 3 || value.length > 32) return translate('auth.validation.usernameLength')
  if (!/^[a-zA-Z0-9_.-]+$/.test(value)) return translate('auth.validation.usernameCharacters')
  return undefined
}

export function validatePassword(value: string): string | undefined {
  if (value.length < 8 || value.length > 128) return translate('auth.validation.passwordLength')
  return undefined
}

export function validateEmail(value: string): string | undefined {
  if (value.length > 254) return translate('auth.validation.emailLength')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return translate('auth.validation.emailInvalid')
  return undefined
}

export function validateSignIn(username: string, password: string): FieldProblems {
  return {
    username: validateUsername(username),
    password: password ? undefined : translate('auth.validation.passwordRequired'),
  }
}

export function validateRegistration(
  email: string,
  username: string,
  password: string,
  confirmPassword: string,
): FieldProblems {
  return {
    email: validateEmail(email),
    username: validateUsername(username),
    password: validatePassword(password),
    confirmPassword:
      password === confirmPassword ? undefined : translate('auth.validation.passwordMismatch'),
  }
}

export function validatePasswordReset(
  password: string,
  confirmPassword: string,
): FieldProblems {
  return {
    password: validatePassword(password),
    confirmPassword:
      password === confirmPassword ? undefined : translate('auth.validation.passwordMismatch'),
  }
}

export function hasProblems(problems: FieldProblems): boolean {
  return Object.values(problems).some(Boolean)
}
