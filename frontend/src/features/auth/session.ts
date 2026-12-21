import { reactive, readonly } from 'vue'
import { clearAccessToken, onAuthLost, refreshAccessToken } from '@/shared/api/client'
import { isApiError } from '@/shared/api/errors'
import { translate } from '@/shared/i18n'
import { translateApiError } from '@/shared/i18n/errors'
import type { Me } from '@/shared/types/api'
import * as authApi from './api/auth'
import { publishSessionInvalidation, subscribeSessionInvalidation } from '@/shared/api/sessionCoordination'

export type SessionStatus = 'unknown' | 'loading' | 'authenticated' | 'anonymous' | 'unavailable'

const state = reactive<{
  status: SessionStatus
  user: Me | null
  error: string | null
  sessionLost: boolean
}>({
  status: 'unknown',
  user: null,
  error: null,
  sessionLost: false,
})

let initPromise: Promise<void> | null = null
let generation = 0
let stopCoordination: (() => void) | null = null

function coordinateSession() {
  if (stopCoordination) return
  stopCoordination = subscribeSessionInvalidation(() => {
    generation += 1
    clearAccessToken()
    state.user = null
    state.status = 'anonymous'
    state.sessionLost = true
    state.error = null
  })
}
if (import.meta.hot) import.meta.hot.dispose(() => stopCoordination?.())

onAuthLost((error) => {
  generation += 1
  state.user = null
  state.status = 'anonymous'
  state.sessionLost = true
  state.error = error ? translateApiError(error) : null
})

async function loadMe(id: number): Promise<void> {
  const user = await authApi.getMe()
  if (id !== generation) return
  state.user = user
  state.status = 'authenticated'
  state.error = null
}

export function initSession(force = false): Promise<void> {
  coordinateSession()
  if (initPromise && !force) return initPromise

  const id = generation
  initPromise = (async () => {
    state.status = state.user ? 'authenticated' : 'loading'
    try {
      const token = await refreshAccessToken()
      if (id !== generation) return
      if (!token) {
        state.user = null
        state.status = 'anonymous'
        return
      }
      await loadMe(id)
    } catch (error) {
      if (id !== generation) return
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        state.user = null
        state.status = 'anonymous'
      } else {
        state.user = null
        state.status = 'unavailable'
        state.error = translateApiError(error)
      }
    }
  })().finally(() => {
    initPromise = null
  })

  return initPromise
}

export async function signIn(username: string, password: string): Promise<void> {
  coordinateSession()
  const id = ++generation
  const response = await authApi.login({ username, password })
  if (id !== generation) throw new DOMException('Session changed', 'AbortError')
  state.user = response.user
  state.status = 'authenticated'
  state.error = null
  state.sessionLost = false
  publishSessionInvalidation('identity-changed')
}

export async function signUp(email: string, username: string, password: string): Promise<boolean> {
  coordinateSession()
  const id = ++generation
  const response = await authApi.register({ email, username, password })
  if (id !== generation) throw new DOMException('Session changed', 'AbortError')
  if (response.verificationRequired) {
    // No session yet: the emailed code must be confirmed first.
    clearAccessToken()
    state.user = null
    state.status = 'anonymous'
    state.error = null
    return true
  }
  state.user = response.user
  state.status = 'authenticated'
  state.error = null
  state.sessionLost = false
  publishSessionInvalidation('identity-changed')
  return false
}

export async function signOut(): Promise<string | null> {
  coordinateSession()
  const id = ++generation
  clearAccessToken()
  state.user = null
  state.status = 'anonymous'
  state.sessionLost = false
  state.error = null
  publishSessionInvalidation('signed-out')
  let warning: string | null = null
  try {
    await authApi.logout()
  } catch {
    warning = translate('auth.messages.signOutUnavailable')
  } finally {
    if (id === generation) clearAccessToken()
  }
  return warning
}

export async function refreshUser(): Promise<void> {
  if (state.status !== 'authenticated') return
  const id = generation
  const user = await authApi.getMe()
  if (id === generation) state.user = user
}

export function forgetSession(): void {
  generation += 1
  clearAccessToken()
  state.user = null
  state.status = 'anonymous'
  state.error = null
  state.sessionLost = false
}

export function useSession() {
  return {
    state: readonly(state),
    initSession,
    signIn,
    signUp,
    signOut,
    refreshUser,
    forgetSession,
  }
}
