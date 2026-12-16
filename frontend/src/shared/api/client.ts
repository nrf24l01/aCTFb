import { apiV2BaseUrl } from '@/shared/config/env'
import type { ApiErrorBody, TokenResponse } from '@/shared/types/api'
import {
  ApiError,
  MalformedResponseError,
  NetworkError,
  TimeoutError,
  isCancellationError,
  isApiError,
  isMalformedResponseError,
  isTimeoutAbortError,
  parseRetryAfter,
} from './errors'
import { isIdempotencyKey } from './idempotency'
import { withSessionLock } from './sessionCoordination'

/**
 * Access JWT lives only in this module variable. It is never written to
 * localStorage, sessionStorage, IndexedDB, URLs, or logs. A page reload
 * recovers the session by replaying the HttpOnly refresh cookie.
 */
let accessToken: string | null = null
let refreshInFlight: Promise<TokenResponse | null> | null = null
let authLostHandler: ((error?: unknown) => void) | null = null
/**
 * A failed refresh can be observed by every request that shared it. The
 * handler must run once per session loss, not once per waiting request.
 */
let authLostNotified = false
let identityGeneration = 0
let refreshGeneration = 0
let autoRefreshAllowed = true

export function getAccessToken(): string | null {
  return accessToken
}

export function setAccessToken(token: string | null): void {
  identityGeneration += 1
  autoRefreshAllowed = Boolean(token)
  accessToken = token
  if (token) authLostNotified = false
}

export function clearAccessToken(): void {
  identityGeneration += 1
  autoRefreshAllowed = false
  accessToken = null
}

export function onAuthLost(handler: (error?: unknown) => void): void {
  authLostHandler = handler
}

function notifyAuthLost(error?: unknown): void {
  clearAccessToken()
  if (authLostNotified) return
  authLostNotified = true
  authLostHandler?.(error)
}

/** Turn a transport exception into a typed, safe failure. */
function transportFailure(error: unknown, signal?: AbortSignal): unknown {
  if (isTimeoutAbortError(error)) return new TimeoutError()
  if (signal?.aborted && isTimeoutAbortError(signal.reason)) return new TimeoutError()
  // A caller-owned cancellation is rethrown untouched: it is not an error.
  if (isCancellationError(error)) return error
  return new NetworkError()
}

/**
 * A safe JSON read. An unreadable body becomes a typed error instead of a raw
 * `SyntaxError`, so no parser text (which can quote response bytes) reaches the
 * UI, and a successful request with a broken body is not mistaken for data.
 */
function parseJsonBody(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new MalformedResponseError()
  }
}

/**
 * A 2xx body read. A connection drop after the status line was received is a
 * transport failure, not an answer about the operation: it is typed the same
 * way as the request itself, so callers see a `NetworkError` whose outcome is
 * unknown and can retry a keyed write safely instead of treating the mutation
 * as failed.
 */
async function readSuccessBody(response: Response, signal?: AbortSignal): Promise<string> {
  try {
    return await response.text()
  } catch (error) {
    throw transportFailure(error, signal)
  }
}

function fallbackErrorBody(status: number, statusText: string): ApiErrorBody {
  const unavailable = status === 502 || status === 503 || status === 504
  return {
    code: unavailable ? 'DEPENDENCY_UNAVAILABLE' : 'INTERNAL_ERROR',
    message: unavailable
      ? 'The server is unavailable. Try again shortly.'
      : status >= 500
        ? 'The server failed to respond. Try again shortly.'
        : statusText,
    traceId: '',
    timestamp: '',
    path: '',
  }
}

async function readError(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers?.get('Retry-After') ?? null)
  let body: unknown
  try {
    const raw = await response.text()
    body = raw.trim() ? parseJsonBody(raw) : fallbackErrorBody(response.status, response.statusText)
  } catch {
    body = fallbackErrorBody(response.status, response.statusText)
  }
  return new ApiError(response.status, body as ApiErrorBody, { retryAfterSeconds })
}

/**
 * Single-flight refresh. Concurrent 401s share one refresh request, and the
 * refresh cookie is the only credential involved. The refresh request itself
 * never goes through `apiRequest`, so it cannot recurse into another refresh.
 */
export function refreshAccessToken(): Promise<TokenResponse | null> {
  const generation = identityGeneration
  if (refreshInFlight && refreshGeneration === generation) return refreshInFlight
  refreshGeneration = generation

  const flight = withSessionLock(async () => {
    if (generation !== identityGeneration) return null
    let response: Response
    try {
      response = await fetch(`${apiV2BaseUrl}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      })
    } catch (error) {
      throw transportFailure(error)
    }

    if (generation !== identityGeneration) return null
    if (response.status === 401 || response.status === 403) {
      // Surface the real refresh failure (missing/invalid/expired token,
      // disabled account, origin policy) instead of a generic request error.
      throw await readError(response)
    }
    if (!response.ok) {
      throw await readError(response)
    }
    const raw = await readSuccessBody(response)
    if (generation !== identityGeneration) return null
    if (!raw.trim()) throw new MalformedResponseError()
    const token = parseJsonBody(raw) as Partial<TokenResponse> | null
    if (!token || typeof token.accessToken !== 'string' || !token.accessToken) {
      throw new MalformedResponseError()
    }
    accessToken = token.accessToken
    autoRefreshAllowed = true
    authLostNotified = false
    return token as TokenResponse
  }).finally(() => {
    if (refreshInFlight === flight) refreshInFlight = null
  })
  refreshInFlight = flight
  return flight
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
  auth?: boolean
  signal?: AbortSignal
  /** Internal: a 401 may be retried exactly once after a successful refresh. */
  retryOn401?: boolean
}

const SAFE_REPLAY_METHODS = new Set(['GET', 'HEAD'])

/**
 * After a successful refresh, only requests whose replay cannot duplicate a
 * side effect are sent again: reads, and writes that carry the documented
 * `Idempotency-Key` (the server returns the same logical result for an exact
 * retry). Every other write is surfaced to the caller so the user decides.
 */
function isReplaySafe(method: string, headers: Record<string, string>): boolean {
  if (SAFE_REPLAY_METHODS.has(method)) return true
  const key = headers['Idempotency-Key'] ?? headers['idempotency-key']
  return typeof key === 'string' && isIdempotencyKey(key)
}

/**
 * Only a real authorization answer ends the session. A transient network or
 * timeout failure during refresh leaves the session unknown, so the user is not
 * silently signed out; the next request can refresh again.
 */
function isTerminalRefreshFailure(error: unknown): boolean {
  if (isMalformedResponseError(error)) return true
  return isApiError(error) && (error.status === 401 || error.status === 403)
}

function requiresUserAction(error: ApiError): ApiError {
  return new ApiError(
    error.status,
    {
      code: error.code,
      message: error.message,
      traceId: error.traceId,
      timestamp: error.timestamp,
      path: error.path,
      fieldErrors: error.fieldErrors,
      details: error.details,
    },
    { retryAfterSeconds: error.retryAfterSeconds, requiresUserAction: true },
  )
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const generation = identityGeneration
  const {
    method = 'GET',
    body,
    headers = {},
    auth = true,
    signal,
    retryOn401 = true,
  } = options

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  }
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json'
  if (auth && accessToken) requestHeaders.Authorization = `Bearer ${accessToken}`

  let response: Response
  try {
    response = await fetch(`${apiV2BaseUrl}${path}`, {
      // Authorized responses are per-account: never serve one principal's
      // data from the HTTP cache to another (the backend varies only on
      // Origin). no-store keeps memory/disk caches out of account switches.
      cache: 'no-store',
      method,
      credentials: 'include',
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (error) {
    throw transportFailure(error, signal)
  }

  if (response.status === 401 && auth) {
    if (generation !== identityGeneration) throw requiresUserAction(await readError(response))
    // Logout/remote identity change requires explicit session initialization or
    // sign-in. An unrelated public read must not silently adopt a new cookie.
    if (!autoRefreshAllowed) throw requiresUserAction(await readError(response))
    if (retryOn401) {
      let refreshFailure: unknown = null
      try {
        await refreshAccessToken()
      } catch (error) {
        refreshFailure = error
      }
      if (generation !== identityGeneration) throw requiresUserAction(await readError(response))
      if (refreshFailure) {
        // A network/timeout failure during refresh is not proof the session
        // ended; only an authorization answer is terminal.
        if (isTerminalRefreshFailure(refreshFailure)) notifyAuthLost(refreshFailure)
        throw refreshFailure
      }
      if (isReplaySafe(method, requestHeaders)) {
        return apiRequest<T>(path, { ...options, retryOn401: false })
      }
      // The session is valid again, but replaying this request could duplicate
      // a write. Let the user submit again instead of doing it silently.
      throw requiresUserAction(await readError(response))
    }
    // Either refresh was impossible or the retried request still got 401.
    const error = await readError(response)
    notifyAuthLost(error)
    throw error
  }

  if (!response.ok) {
    throw await readError(response)
  }
  if (auth && generation !== identityGeneration) throw new DOMException('Session changed', 'AbortError')

  if (response.status === 204) return undefined as T
  // A successful response is allowed to have no body (for example 201 Created
  // without a representation). Parsing that as JSON would surface a fake
  // "Unexpected end of JSON input" error for a request that actually succeeded.
  const raw = await readSuccessBody(response, signal)
  if (raw.trim() === '') return undefined as T
  return parseJsonBody(raw) as T
}

export function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>(path, { signal })
}

export function apiPost<T>(path: string, body?: unknown, extra?: Partial<RequestOptions>): Promise<T> {
  return apiRequest<T>(path, { ...extra, method: 'POST', body })
}

export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'PATCH', body })
}

export function apiPut<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'PUT', body })
}

export function apiDelete(path: string): Promise<void> {
  return apiRequest<void>(path, { method: 'DELETE' })
}
