import type { ApiErrorBody, FieldError } from '@/shared/types/api'

/**
 * Typed boundary adapter for every failure the UI can receive.
 *
 * The wire contract stays `docs/swagger.yaml`; this module only normalizes an
 * already-received failure into one safe model. It never invents server
 * guarantees, never re-sends a request and never includes a request body, a
 * submitted answer, a credential or a raw response body in its output.
 *
 * The exported classes and helpers keep their previous signatures so existing
 * feature code keeps working:
 * `ApiError(status, body)`, `NetworkError`, `isApiError`, `isNetworkError`,
 * `errorMessage`, `errorReference`.
 */

/** The request never reached the backend, or the connection dropped. */
export class NetworkError extends Error {
  constructor(message = 'Network request failed') {
    super(message)
    this.name = 'NetworkError'
  }
}

/**
 * The request was canceled by a timeout rather than by the caller. The
 * operation outcome is unknown: the server may still have applied it.
 */
export class TimeoutError extends Error {
  constructor(message = 'The request timed out') {
    super(message)
    this.name = 'TimeoutError'
  }
}

/**
 * The server answered, but the body is not the documented JSON shape. No raw
 * body is kept, so nothing unreadable can reach the UI or a log.
 */
export class MalformedResponseError extends Error {
  constructor(message = 'The server returned an unreadable response') {
    super(message)
    this.name = 'MalformedResponseError'
  }
}

export interface ApiErrorMeta {
  /**
   * `Retry-After` as sent by the server (seconds). `null` means the server did
   * not send a usable value, so no cooldown is invented.
   */
  retryAfterSeconds?: number | null
  /**
   * True when the session was renewed but the request was not replayed because
   * replaying it would not be safe. The caller must let the user act again.
   */
  requiresUserAction?: boolean
}

/** The backend answered with a non-2xx ApiError/ValidationError envelope. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly traceId: string
  readonly timestamp: string
  readonly path: string
  readonly fieldErrors: FieldError[]
  readonly details?: Record<string, unknown>
  readonly retryAfterSeconds: number | null
  /** Epoch milliseconds derived from `retryAfterSeconds` at construction. */
  readonly retryAfterAt: number | null
  readonly requiresUserAction: boolean

  constructor(status: number, body: ApiErrorBody, meta: ApiErrorMeta = {}) {
    const safe = normalizeErrorBody(body)
    // Server text is untrusted: the class never carries a raw envelope message.
    super(sanitizeServerText(safe.message) ?? 'Request failed')
    this.name = 'ApiError'
    this.status = Number.isFinite(status) ? status : 0
    this.code = safe.code
    this.traceId = safe.traceId
    this.timestamp = safe.timestamp
    this.path = safe.path
    this.fieldErrors = safe.fieldErrors ?? []
    this.details = safe.details
    this.retryAfterSeconds =
      typeof meta.retryAfterSeconds === 'number' && Number.isFinite(meta.retryAfterSeconds)
        ? Math.max(0, Math.trunc(meta.retryAfterSeconds))
        : null
    this.retryAfterAt =
      this.retryAfterSeconds === null ? null : Date.now() + this.retryAfterSeconds * 1000
    this.requiresUserAction = meta.requiresUserAction === true
  }

  fieldIssue(field: string): string | undefined {
    return this.fieldErrors.find((item) => item.field === field || item.field.endsWith(`.${field}`))
      ?.issue
  }
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const SAFE_REFERENCE = /^[A-Za-z0-9._:-]{1,128}$/
const SAFE_FIELD = /^[A-Za-z0-9_.[\]-]{1,200}$/
const MAX_FIELD_ERRORS = 50

/**
 * Server text is untrusted. Reject anything that looks like an implementation
 * leak (SQL, stack trace, JSON body, markup, credential material) and cap the
 * length so a hostile or broken response cannot become UI prose.
 */
export function sanitizeServerText(value: unknown, maxLength = 400): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim()
  if (!text) return null
  if (text.length > maxLength) return null
  if (/[<>]/.test(text) && /<[a-z!/]/i.test(text)) return null
  if (/^\s*[[{]/.test(text)) return null
  if (/\b(SQLSTATE|pgx|pq:|sql:|syntax error at or near|duplicate key value|relation "|column ")/i.test(text)) {
    return null
  }
  // A real SQL statement carries structure (a wildcard, a comparison, a
  // quoted identifier or a WHERE clause); plain prose such as "Select a team
  // from the list" must still be displayable as human validation.
  if (
    /\bselect\b[^;]{0,200}\bfrom\b/i.test(text) &&
    (/[*=;`"]/.test(text) || /\bwhere\b/i.test(text))
  ) {
    return null
  }
  if (/\b(insert\s+into|update\s+[A-Za-z_."]+\s+set|delete\s+from|alter\s+table|create\s+table|drop\s+table)\b/i.test(text)) {
    return null
  }
  if (/(^|\n)\s*at\s+\S+\(|goroutine \d+|panic:|\.go:\d+|Traceback \(most recent call last\)/i.test(text)) {
    return null
  }
  if (/(bearer\s+\S{8,}|eyJ[A-Za-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|authorization:\s*\S+|set-cookie:)/i.test(text)) {
    return null
  }
  // A JavaScript runtime failure is implementation prose, not user copy.
  if (/(cannot read propert|is not a function|is not iterable|of undefined|of null|maximum call stack)/i.test(text)) {
    return null
  }
  return text.replace(/\s+/g, ' ')
}

function sanitizeReference(value: unknown): string {
  return typeof value === 'string' && SAFE_REFERENCE.test(value) ? value : ''
}

function sanitizeFieldErrors(value: unknown): FieldError[] {
  if (!Array.isArray(value)) return []
  const out: FieldError[] = []
  for (const entry of value) {
    if (out.length >= MAX_FIELD_ERRORS) break
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const field = typeof record.field === 'string' ? record.field : ''
    if (!SAFE_FIELD.test(field)) continue
    const issue = sanitizeServerText(record.issue, 300)
    if (!issue) continue
    const code =
      typeof record.code === 'string' && SAFE_CODE.test(record.code) ? record.code : undefined
    out.push(code ? { field, issue, code } : { field, issue })
  }
  return out
}

/** Defensive copy of an untrusted envelope. Never throws on malformed input. */
export function normalizeErrorBody(body: unknown): ApiErrorBody {
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  return {
    code: typeof record.code === 'string' && SAFE_CODE.test(record.code) ? record.code : 'INTERNAL_ERROR',
    message: typeof record.message === 'string' ? record.message : '',
    traceId: sanitizeReference(record.traceId),
    timestamp: typeof record.timestamp === 'string' ? record.timestamp : '',
    path: typeof record.path === 'string' ? record.path.slice(0, 512) : '',
    details:
      record.details && typeof record.details === 'object'
        ? (record.details as Record<string, unknown>)
        : undefined,
    fieldErrors: sanitizeFieldErrors(record.fieldErrors),
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

export function isNetworkError(error: unknown): error is NetworkError {
  return error instanceof NetworkError
}

export function isTimeoutError(error: unknown): error is TimeoutError {
  return error instanceof TimeoutError
}

export function isMalformedResponseError(error: unknown): error is MalformedResponseError {
  return error instanceof MalformedResponseError
}

/** A caller-owned `AbortController` cancellation, or a timeout abort signal. */
export function isCancellationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: unknown }).name
  return name === 'AbortError' || (name === 'DOMException' && (error as { code?: unknown }).code === 20)
}

/** `AbortSignal.timeout()` aborts with a `TimeoutError` DOMException. */
export function isTimeoutAbortError(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && (error as { name?: unknown }).name === 'TimeoutError'
}

export type ErrorKind =
  | 'validation'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'unavailable'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'unknown'

export interface NormalizedError {
  kind: ErrorKind
  /** Approved, safe display text. Empty only for cancellations. */
  message: string
  status: number | null
  /** Documented machine code when the envelope carried a safe one. */
  code: string | null
  fieldErrors: FieldError[]
  retryAfterSeconds: number | null
  retryAfterAt: number | null
  /** Safe correlation id; never synthesized. */
  reference: string | null
  context: string | null
  /** False when the server may still have applied the operation. */
  outcomeKnown: boolean
  cancelled: boolean
  /** True when the session was renewed and the user must act again. */
  requiresUserAction: boolean
}

/**
 * Parse a `Retry-After` value. Supports both documented forms: delay-seconds
 * and an HTTP-date. Returns `null` for anything unusable, so no cooldown is
 * invented from a broken header.
 */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  if (/^\d+$/.test(text)) {
    const seconds = Number.parseInt(text, 10)
    return Number.isSafeInteger(seconds) ? seconds : null
  }
  if (/^\d+\.\d+$/.test(text)) return null
  if (/^-/.test(text)) return null
  // Only a real HTTP-date (or ISO timestamp) is a date here; a decimal like
  // "1.5" must not become "wait until 1970".
  const isHttpDate = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)
  const isIsoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/.test(text)
  if (!isHttpDate && !isIsoDate) return null
  const at = Date.parse(text)
  if (!Number.isFinite(at)) return null
  const diff = Math.ceil((at - now) / 1000)
  return diff > 0 ? diff : 0
}

/**
 * Documented codes first, HTTP status second. Domain errors legitimately share
 * a status, so a code always wins when the server sent a documented one.
 */
const CODE_KIND: Record<string, ErrorKind> = {
  VALIDATION_FAILED: 'validation',
  INVALID_JSON: 'validation',
  CURRENT_PASSWORD_INCORRECT: 'validation',
  PAYLOAD_TOO_LARGE: 'validation',
  FILE_TOO_LARGE: 'validation',
  UNSUPPORTED_MEDIA_TYPE: 'validation',
  UNSUPPORTED_FILE_TYPE: 'validation',
  INVALID_COMMIT: 'validation',
  INVALID_ENDPOINT_TEMPLATE: 'validation',
  INVALID_TEAM_INVITE_KEY: 'validation',
  INVALID_INVITE_CODE: 'validation',
  JOIN_CODE_INVALID: 'validation',
  JOIN_CODE_REQUIRED: 'validation',
  WRONG_PARTICIPATION_MODE: 'validation',

  UNAUTHORIZED: 'unauthenticated',
  REFRESH_TOKEN_MISSING: 'unauthenticated',
  REFRESH_TOKEN_INVALID: 'unauthenticated',
  REFRESH_TOKEN_EXPIRED: 'unauthenticated',
  INVALID_CREDENTIALS: 'unauthenticated',

  FORBIDDEN: 'forbidden',
  USER_DISABLED: 'forbidden',
  ORIGIN_NOT_ALLOWED: 'forbidden',
  BOARD_ACCESS_DENIED: 'forbidden',
  FILE_ACCESS_DENIED: 'forbidden',
  SUBMISSION_DRAFT_ACCESS_DENIED: 'forbidden',
  ROLE_GRANT_NOT_ALLOWED: 'forbidden',
  RATING_HIDDEN: 'forbidden',
  MODULE_NOT_AVAILABLE: 'forbidden',
  TASK_NOT_AVAILABLE: 'forbidden',
  INSTANCE_ACTION_NOT_ALLOWED: 'forbidden',
  RUN_ACTION_NOT_ALLOWED: 'forbidden',
  ENVIRONMENT_ACTION_NOT_ALLOWED: 'forbidden',
  ACTION_NOT_SUPPORTED: 'forbidden',

  BOARD_NOT_FOUND: 'not_found',
  MODULE_NOT_FOUND: 'not_found',
  TASK_NOT_FOUND: 'not_found',
  SUBMISSION_NOT_FOUND: 'not_found',
  FILE_NOT_FOUND: 'not_found',
  INSTANCE_NOT_FOUND: 'not_found',
  INTEGRATION_NOT_FOUND: 'not_found',
  ACCESS_GROUP_NOT_FOUND: 'not_found',
  AUDIENCE_NOT_FOUND: 'not_found',
  TEAM_NOT_FOUND: 'not_found',
  USER_NOT_FOUND: 'not_found',
  ROLE_BINDING_NOT_FOUND: 'not_found',
  REPOSITORY_BINDING_NOT_FOUND: 'not_found',
  RUN_NOT_FOUND: 'not_found',
  VULNERABILITY_NOT_FOUND: 'not_found',
  PENTEST_CONFIG_NOT_FOUND: 'not_found',
  ENVIRONMENT_NOT_FOUND: 'not_found',
  SUBMISSION_DRAFT_NOT_FOUND: 'not_found',
  COMMIT_NOT_FOUND: 'not_found',
  INSTANCE_TEMPLATE_NOT_FOUND: 'not_found',
  PROXMOX_TEMPLATE_NOT_FOUND: 'not_found',

  BOARD_STATE_CONFLICT: 'conflict',
  MODULE_STATE_CONFLICT: 'conflict',
  BOARD_SLUG_ALREADY_EXISTS: 'conflict',
  BOARD_REGISTRATION_CLOSED: 'conflict',
  BOARD_NOT_JOINED: 'conflict',
  BOARD_LEAVE_NOT_ALLOWED: 'conflict',
  BOARD_DELETE_NOT_ALLOWED: 'conflict',
  BOARD_TEAM_CHANGES_LOCKED: 'conflict',
  BOARD_NOT_STARTED: 'conflict',
  BOARD_NOT_ACTIVE: 'conflict',
  BOARD_FINISHED: 'conflict',
  ALREADY_JOINED: 'conflict',
  TASK_ALREADY_SOLVED: 'conflict',
  TASK_IN_USE: 'conflict',
  TASK_TYPE_NOT_ALLOWED: 'conflict',
  MODULE_TYPE_MISMATCH: 'conflict',
  MODULE_NAME_ALREADY_EXISTS: 'conflict',
  MODULE_DELETE_NOT_ALLOWED: 'conflict',
  IDEMPOTENCY_KEY_REUSED: 'conflict',
  SUBMISSION_ALREADY_REVIEWED: 'conflict',
  SUBMISSION_REVIEW_NOT_ALLOWED: 'conflict',
  SUBMISSION_DRAFT_ALREADY_OPEN: 'conflict',
  SUBMISSION_DRAFT_ALREADY_USED: 'conflict',
  SUBMISSION_DRAFT_EXPIRED: 'conflict',
  SUBMISSION_FILES_NOT_ALLOWED: 'conflict',
  SUBMISSION_FILE_LIMIT_REACHED: 'conflict',
  TEAM_FULL: 'conflict',
  TEAM_NAME_ALREADY_EXISTS: 'conflict',
  TEAM_NOT_EMPTY: 'conflict',
  TEAM_CAPTAIN_REQUIRED: 'conflict',
  TEAM_CAPTAIN_MUST_TRANSFER: 'conflict',
  TEAM_CAPTAIN_UNCHANGED: 'conflict',
  TEAM_MEMBER_NOT_FOUND: 'conflict',
  TEAM_CREATION_DISABLED: 'conflict',
  USER_ALREADY_IN_TEAM: 'conflict',
  EMAIL_ALREADY_EXISTS: 'conflict',
  USERNAME_ALREADY_EXISTS: 'conflict',
  EMAIL_ALREADY_VERIFIED: 'conflict',
  ACCESS_GROUP_ALREADY_EXISTS: 'conflict',
  ACCESS_GROUP_IN_USE: 'conflict',
  ACCESS_GROUP_MEMBER_EXISTS: 'conflict',
  ACCESS_GROUP_MEMBER_NOT_FOUND: 'conflict',
  AUDIENCE_NAME_ALREADY_EXISTS: 'conflict',
  AUDIENCE_IN_USE: 'conflict',
  AUDIENCE_MEMBER_ALREADY_EXISTS: 'conflict',
  AUDIENCE_MEMBER_NOT_FOUND: 'conflict',
  ROLE_BINDING_ALREADY_EXISTS: 'conflict',
  INTEGRATION_IN_USE: 'conflict',
  INTEGRATION_NAME_ALREADY_EXISTS: 'conflict',
  REPOSITORY_ALREADY_BOUND: 'conflict',
  REPOSITORY_BINDING_IN_USE: 'conflict',
  RUN_ALREADY_QUEUED: 'conflict',
  ENVIRONMENT_ALREADY_EXISTS: 'conflict',
  ENVIRONMENT_OPERATION_IN_PROGRESS: 'conflict',
  INSTANCE_ALREADY_EXISTS: 'conflict',
  INSTANCE_LIMIT_REACHED: 'conflict',
  INSTANCE_OPERATION_IN_PROGRESS: 'conflict',
  INSTANCE_EXPIRED: 'conflict',
  INSTANCE_EXTENSION_DISABLED: 'conflict',
  INSTANCE_EXTENSION_LIMIT_REACHED: 'conflict',
  INSTANCE_MAX_LIFETIME_REACHED: 'conflict',
  RESET_LIMIT_REACHED: 'conflict',
  VULNERABILITY_KEY_ALREADY_EXISTS: 'conflict',
  VULNERABILITY_IN_USE: 'conflict',
  FILE_ALREADY_ATTACHED: 'conflict',
  FILE_CONTEXT_MISMATCH: 'conflict',
  FILE_IN_USE: 'conflict',
  FILE_NOT_READY: 'conflict',
  FILE_UPLOAD_EXPIRED: 'conflict',
  FILE_VALIDATION_PENDING: 'conflict',
  FILE_REJECTED: 'conflict',
  FILE_CHECKSUM_MISMATCH: 'conflict',
  FILE_SIZE_MISMATCH: 'conflict',
  RESET_TOKEN_USED: 'conflict',
  RESET_TOKEN_EXPIRED: 'conflict',
  RESET_TOKEN_INVALID: 'conflict',
  VERIFICATION_TOKEN_USED: 'conflict',
  VERIFICATION_TOKEN_EXPIRED: 'conflict',
  VERIFICATION_TOKEN_INVALID: 'conflict',
  WEBHOOK_ALREADY_PROCESSED: 'conflict',
  WEBHOOK_REPLAYED: 'conflict',
  WEBHOOK_STALE: 'conflict',
  UNSUPPORTED_GIT_EVENT: 'conflict',
  INVALID_WEBHOOK_PAYLOAD: 'conflict',
  INVALID_WEBHOOK_SIGNATURE: 'conflict',

  RATE_LIMITED: 'rate_limited',
  SUBMISSION_RATE_LIMITED: 'rate_limited',
  RUN_RATE_LIMITED: 'rate_limited',

  DEPENDENCY_UNAVAILABLE: 'unavailable',
  DEPENDENCY_ERROR: 'unavailable',
  INSTANCE_PROVIDER_UNAVAILABLE: 'unavailable',
  PROXMOX_UNAVAILABLE: 'unavailable',
  RUNNER_UNAVAILABLE: 'unavailable',
  GIT_PROVIDER_ERROR: 'unavailable',
  PROXMOX_ERROR: 'unavailable',
  CHECKER_ERROR: 'unavailable',
  S3_PRESIGN_FAILED: 'unavailable',
  INSTANCE_PROVISION_FAILED: 'unavailable',
  INSTANCE_DESTROY_FAILED: 'unavailable',
  INSTANCE_TEMPLATE_INVALID: 'unavailable',
  INTEGRATION_CONNECTION_FAILED: 'unavailable',
  INTEGRATION_BASE_URL_NOT_ALLOWED: 'unavailable',
  REPOSITORY_NOT_CONFIGURED: 'unavailable',
  TASK_INSTANCE_NOT_SUPPORTED: 'unavailable',
}

const STATUS_KIND: Array<[number, ErrorKind]> = [
  [400, 'validation'],
  [401, 'unauthenticated'],
  [403, 'forbidden'],
  [404, 'not_found'],
  [409, 'conflict'],
  [412, 'conflict'],
  [413, 'validation'],
  [415, 'validation'],
  [422, 'validation'],
  [429, 'rate_limited'],
  [502, 'unavailable'],
  [503, 'unavailable'],
  [504, 'unavailable'],
]

function kindOfCode(code: string): ErrorKind | null {
  return Object.hasOwn(CODE_KIND, code) ? CODE_KIND[code] : null
}

function kindOfStatus(status: number): ErrorKind | null {
  for (const [candidate, kind] of STATUS_KIND) {
    if (status === candidate) return kind
  }
  if (status >= 500 && status <= 599) return 'unknown'
  return null
}

/** Status text and bare HTTP phrases carry no information; replace them. */
const UNINFORMATIVE = new Set([
  'internal server error',
  'request failed',
  'error',
  'bad request',
  'not found',
  'unauthorized',
  'forbidden',
  'too many requests',
  'service unavailable',
  'unexpected error',
  'bad gateway',
  'gateway timeout',
  'conflict',
  'unprocessable entity',
  'payload too large',
  'unsupported media type',
  'validation failed',
])

function fallbackMessage(kind: ErrorKind, context: string | null, retryAfterSeconds: number | null): string {
  switch (kind) {
    case 'validation':
      return 'Some values need attention. Check the highlighted fields.'
    case 'unauthenticated':
      return 'Your session has expired. Sign in again to continue.'
    case 'forbidden':
      return 'You do not have permission to do that.'
    case 'not_found':
      return 'That item is no longer available.'
    case 'conflict':
      return 'This changed elsewhere. Reload and try again.'
    case 'rate_limited':
      return retryAfterSeconds !== null && retryAfterSeconds > 0
        ? `Too many attempts. Try again in ${retryAfterSeconds} seconds.`
        : 'Too many attempts. Try again later.'
    case 'unavailable':
      return 'The service is unavailable right now. Try again shortly.'
    case 'network':
      return 'Cannot reach the server. Check your connection and retry.'
    case 'timeout':
      return 'The request timed out before the server answered.'
    case 'cancelled':
      return ''
    default:
      return context
        ? `Could not ${context}. Try again.`
        : 'The request could not be completed. Try again.'
  }
}

function displayMessage(
  error: unknown,
  kind: ErrorKind,
  context: string | null,
  retryAfterSeconds: number | null,
): string {
  if (kind === 'cancelled') return ''
  if (isNetworkError(error)) return fallbackMessage('network', context, retryAfterSeconds)
  if (isTimeoutError(error)) return fallbackMessage('timeout', context, retryAfterSeconds)
  if (isMalformedResponseError(error)) {
    return 'The server returned an unreadable response. Try again.'
  }
  if (isApiError(error)) {
    if (error.requiresUserAction) {
      return 'Your session was renewed, but this action was not repeated. Submit it again.'
    }
    const candidate = sanitizeServerText(error.message)
    if (candidate && !UNINFORMATIVE.has(candidate.toLowerCase())) return candidate
    return fallbackMessage(kind, context, retryAfterSeconds)
  }
  if (error instanceof Error) {
    // A client-side Error message is authored by our own code, but it can still
    // wrap a technical cause; keep only plain human text.
    const candidate = sanitizeServerText(error.message)
    if (candidate && !UNINFORMATIVE.has(candidate.toLowerCase())) return candidate
  }
  return fallbackMessage(kind, context, retryAfterSeconds)
}

/**
 * One typed model for API, network, timeout, cancellation and unexpected
 * failures. `context` is a short verb phrase ("save changes") used only when no
 * safe message exists, so unknown envelopes still get useful operation copy.
 */
export function normalizeError(error: unknown, context?: string | null): NormalizedError {
  const normalizedContext = typeof context === 'string' && context.trim() ? context.trim() : null

  if (isCancellationError(error)) {
    return {
      kind: 'cancelled',
      message: '',
      status: null,
      code: null,
      fieldErrors: [],
      retryAfterSeconds: null,
      retryAfterAt: null,
      reference: null,
      context: normalizedContext,
      outcomeKnown: false,
      cancelled: true,
      requiresUserAction: false,
    }
  }

  if (isApiError(error)) {
    const codeKind = kindOfCode(error.code)
    const statusKind = kindOfStatus(error.status)
    const kind = codeKind ?? statusKind ?? 'unknown'
    return {
      kind,
      message: displayMessage(error, kind, normalizedContext, error.retryAfterSeconds),
      status: error.status,
      code: error.code,
      fieldErrors: error.fieldErrors,
      retryAfterSeconds: error.retryAfterSeconds,
      retryAfterAt: error.retryAfterAt,
      reference: error.traceId || null,
      context: normalizedContext,
      // A 4xx is an explicit rejection. A 5xx may have failed after a partial
      // write, so the client cannot claim the operation did not happen.
      outcomeKnown: error.status > 0 && error.status < 500,
      cancelled: false,
      requiresUserAction: error.requiresUserAction,
    }
  }

  if (isNetworkError(error)) {
    return {
      kind: 'network',
      message: displayMessage(error, 'network', normalizedContext, null),
      status: null,
      code: null,
      fieldErrors: [],
      retryAfterSeconds: null,
      retryAfterAt: null,
      reference: null,
      context: normalizedContext,
      // The request may have reached the server before the connection dropped.
      outcomeKnown: false,
      cancelled: false,
      requiresUserAction: false,
    }
  }

  if (isTimeoutError(error)) {
    return {
      kind: 'timeout',
      message: displayMessage(error, 'timeout', normalizedContext, null),
      status: null,
      code: null,
      fieldErrors: [],
      retryAfterSeconds: null,
      retryAfterAt: null,
      reference: null,
      context: normalizedContext,
      outcomeKnown: false,
      cancelled: false,
      requiresUserAction: false,
    }
  }

  if (isMalformedResponseError(error)) {
    return {
      kind: 'unknown',
      message: displayMessage(error, 'unknown', normalizedContext, null),
      status: null,
      code: null,
      fieldErrors: [],
      retryAfterSeconds: null,
      retryAfterAt: null,
      reference: null,
      context: normalizedContext,
      outcomeKnown: false,
      cancelled: false,
      requiresUserAction: false,
    }
  }

  return {
    kind: 'unknown',
    message: displayMessage(error, 'unknown', normalizedContext, null),
    status: null,
    code: null,
    fieldErrors: [],
    retryAfterSeconds: null,
    retryAfterAt: null,
    reference: null,
    context: normalizedContext,
    outcomeKnown: false,
    cancelled: false,
    requiresUserAction: false,
  }
}

/**
 * Approved display text. Kept for existing call sites; `context` is optional.
 * Cancellations intentionally return an empty string: they are not feedback.
 */
export function errorMessage(error: unknown, context?: string | null): string {
  return normalizeError(error, context).message
}

/** Human support reference; never includes request bodies or tokens. */
export function errorReference(error: unknown): string | null {
  if (isApiError(error) && error.traceId) return error.traceId
  return null
}

/** Validated field violations for a form summary. */
export function fieldViolations(error: unknown): FieldError[] {
  return isApiError(error) ? error.fieldErrors : []
}
