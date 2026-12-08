import { describe, expect, it } from 'vitest'
import {
  ApiError,
  MalformedResponseError,
  NetworkError,
  TimeoutError,
  errorMessage,
  errorReference,
  fieldViolations,
  isApiError,
  isCancellationError,
  isNetworkError,
  normalizeError,
  parseRetryAfter,
  sanitizeServerText,
} from '@/shared/api/errors'
import type { ApiErrorBody } from '@/shared/types/api'

function body(overrides: Partial<ApiErrorBody> = {}): ApiErrorBody {
  return {
    code: 'INTERNAL_ERROR',
    message: 'Request failed',
    traceId: 'trace-1',
    timestamp: '2026-12-01T10:00:00Z',
    path: '/api/v2/x',
    ...overrides,
  }
}

function abortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

describe('normalizeError documented codes', () => {
  it('maps documented codes to their semantic kind before the status', () => {
    expect(normalizeError(new ApiError(400, body({ code: 'VALIDATION_FAILED' }))).kind).toBe('validation')
    expect(normalizeError(new ApiError(401, body({ code: 'UNAUTHORIZED' }))).kind).toBe('unauthenticated')
    expect(normalizeError(new ApiError(403, body({ code: 'FORBIDDEN' }))).kind).toBe('forbidden')
    expect(normalizeError(new ApiError(404, body({ code: 'TASK_NOT_FOUND' }))).kind).toBe('not_found')
    expect(normalizeError(new ApiError(409, body({ code: 'BOARD_STATE_CONFLICT' }))).kind).toBe('conflict')
    expect(normalizeError(new ApiError(429, body({ code: 'RATE_LIMITED' }))).kind).toBe('rate_limited')
    expect(normalizeError(new ApiError(503, body({ code: 'DEPENDENCY_UNAVAILABLE' }))).kind).toBe('unavailable')
  })

  it('lets a domain code win over a shared status', () => {
    // 403 is both "forbidden" and a revoked capability; the code decides.
    expect(normalizeError(new ApiError(403, body({ code: 'BOARD_ACCESS_DENIED' }))).kind).toBe('forbidden')
    // 409 covers conflicts, an already-reviewed submission and idempotency reuse.
    expect(normalizeError(new ApiError(409, body({ code: 'SUBMISSION_ALREADY_REVIEWED' }))).kind).toBe(
      'conflict',
    )
  })

  it('falls back to the HTTP status for an unknown code', () => {
    expect(normalizeError(new ApiError(409, body({ code: 'SOMETHING_NEW' }))).kind).toBe('conflict')
    expect(normalizeError(new ApiError(422, body({ code: 'SOMETHING_NEW' }))).kind).toBe('validation')
    expect(normalizeError(new ApiError(500, body({ code: 'SOMETHING_NEW' }))).kind).toBe('unknown')
  })

  it('marks a 4xx rejection as a known outcome and a 5xx as uncertain', () => {
    expect(normalizeError(new ApiError(409, body({ code: 'BOARD_STATE_CONFLICT' }))).outcomeKnown).toBe(true)
    expect(normalizeError(new ApiError(500, body({ code: 'INTERNAL_ERROR' }))).outcomeKnown).toBe(false)
  })

  it('keeps a safe documented message instead of replacing it with generic copy', () => {
    const feedback = normalizeError(new ApiError(409, body({ code: 'SUBMISSION_ALREADY_REVIEWED', message: 'Submission already reviewed' })))
    expect(feedback.message).toBe('Submission already reviewed')
    expect(feedback.kind).toBe('conflict')
  })
})

describe('normalizeError unknown and unsafe payloads', () => {
  it('never renders a generic server phrase as the whole answer', () => {
    const feedback = normalizeError(new ApiError(500, body({ message: 'Internal server error' })), 'load the board')
    expect(feedback.message).not.toContain('Internal server error')
    expect(feedback.message).toBe('Could not load the board. Try again.')
  })

  it('gives unknown codes an operation-specific fallback, not undefined or an object', () => {
    const feedback = normalizeError(new ApiError(418, body({ code: 'TEAPOT', message: '' })), 'save changes')
    expect(feedback.kind).toBe('unknown')
    expect(feedback.message).toBe('Could not save changes. Try again.')
    expect(feedback.message).not.toContain('undefined')
    expect(feedback.message).not.toContain('[object')
  })

  it('suppresses SQL, stack traces, JSON bodies, markup and credentials', () => {
    const unsafe = [
      'pq: syntax error at or near "SELECT"',
      'SQLSTATE 23505 duplicate key value violates unique constraint',
      'panic: runtime error: invalid memory address\n\ngoroutine 42 [running]:',
      'internal/boards/store.go:418 +0x1a2',
      'Traceback (most recent call last):\n  File "/app/x.py"',
      '{"code":"INTERNAL_ERROR","message":"x"}',
      '<script>alert(1)</script>',
      'Authorization: Bearer abcdefghijklmnop',
      'eyJhbGciOiJIUzI1NiJ9.payload.signature',
    ]
    for (const message of unsafe) {
      expect(sanitizeServerText(message), message).toBeNull()
      const feedback = normalizeError(new ApiError(500, body({ message })), 'load the page')
      expect(feedback.message, message).toBe('Could not load the page. Try again.')
    }
  })

  it('drops a hostile trace id instead of echoing it as a reference', () => {
    const feedback = normalizeError(
      new ApiError(500, body({ traceId: '<img src=x onerror=alert(1)>' })),
      'load',
    )
    expect(feedback.reference).toBeNull()
    expect(errorReference(new ApiError(500, body({ traceId: '<img src=x onerror=alert(1)>' })))).toBeNull()
    expect(feedback.message).not.toContain('<img')
  })

  it('keeps a real trace id as the support reference', () => {
    const traceId = '4f9d1a2e-0a5f-4a6b-9b0d-8c1e2f3a4b5c'
    const error = new ApiError(500, body({ traceId }))
    expect(normalizeError(error).reference).toBe(traceId)
    expect(errorReference(error)).toBe(traceId)
  })
})

describe('validated field violations', () => {
  it('keeps well-formed violations and their code', () => {
    const error = new ApiError(
      422,
      body({
        code: 'VALIDATION_FAILED',
        fieldErrors: [{ field: 'body.email', issue: 'Invalid value', code: 'INVALID_FORMAT' }],
      }),
    )
    expect(normalizeError(error).fieldErrors).toEqual([
      { field: 'body.email', issue: 'Invalid value', code: 'INVALID_FORMAT' },
    ])
    expect(error.fieldIssue('email')).toBe('Invalid value')
    expect(fieldViolations(error)).toHaveLength(1)
  })

  it('drops malformed, unsafe and non-array field violations', () => {
    const error = new ApiError(422, {
      ...body({ code: 'VALIDATION_FAILED' }),
      // Simulates a broken or hostile envelope.
      fieldErrors: [
        null,
        { field: '', issue: 'x' },
        { field: 'body/weird field', issue: 'x' },
        { field: 'body.text', issue: 'SELECT * FROM users' },
        { field: 'body.title' },
        { field: 'body.title', issue: 'Title is required' },
      ] as unknown as ApiErrorBody['fieldErrors'],
    })
    expect(error.fieldErrors).toEqual([{ field: 'body.title', issue: 'Title is required' }])
    expect(normalizeError(error).fieldErrors).toHaveLength(1)
    expect(fieldViolations(new Error('boom'))).toEqual([])
  })

  it('never exposes a rejected value in the normalized model', () => {
    const error = new ApiError(422, body({
      code: 'VALIDATION_FAILED',
      fieldErrors: [{ field: 'body.text', issue: 'Too long', rejectedValue: 'flag{secret}' }],
    }))
    expect(JSON.stringify(normalizeError(error))).not.toContain('flag{secret}')
  })
})

describe('network, timeout and cancellation', () => {
  it('distinguishes a network failure from a rejected operation', () => {
    const feedback = normalizeError(new NetworkError())
    expect(feedback.kind).toBe('network')
    expect(feedback.outcomeKnown).toBe(false)
    expect(feedback.message).toBe('Cannot reach the server. Check your connection and retry.')
  })

  it('treats a timeout as an unknown outcome with its own copy', () => {
    const feedback = normalizeError(new TimeoutError())
    expect(feedback.kind).toBe('timeout')
    expect(feedback.outcomeKnown).toBe(false)
    expect(feedback.message).toContain('timed out')
  })

  it('is silent for a caller cancellation', () => {
    expect(isCancellationError(abortError())).toBe(true)
    const feedback = normalizeError(abortError())
    expect(feedback.kind).toBe('cancelled')
    expect(feedback.cancelled).toBe(true)
    expect(feedback.message).toBe('')
    expect(errorMessage(abortError())).toBe('')
  })

  it('treats a malformed response as a safe unknown failure', () => {
    const feedback = normalizeError(new MalformedResponseError())
    expect(feedback.kind).toBe('unknown')
    expect(feedback.outcomeKnown).toBe(false)
    expect(feedback.message).toBe('The server returned an unreadable response. Try again.')
  })

  it('keeps the previous predicate helpers working', () => {
    expect(isApiError(new ApiError(500, body()))).toBe(true)
    expect(isApiError(new NetworkError())).toBe(false)
    expect(isNetworkError(new NetworkError())).toBe(true)
    expect(isNetworkError(new ApiError(500, body()))).toBe(false)
  })
})

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-01T10:00:00Z')

  it('accepts delay-seconds', () => {
    expect(parseRetryAfter('120', now)).toBe(120)
    expect(parseRetryAfter(' 7 ', now)).toBe(7)
    expect(parseRetryAfter('0', now)).toBe(0)
  })

  it('accepts an HTTP-date', () => {
    expect(parseRetryAfter('Tue, 01 Dec 2026 10:01:30 GMT', now)).toBe(90)
  })

  it('rejects unusable values instead of inventing a cooldown', () => {
    expect(parseRetryAfter(null, now)).toBeNull()
    expect(parseRetryAfter('', now)).toBeNull()
    expect(parseRetryAfter('soon', now)).toBeNull()
    expect(parseRetryAfter('-30', now)).toBeNull()
    expect(parseRetryAfter('1.5', now)).toBeNull()
  })

  it('clamps a date in the past to zero rather than a negative wait', () => {
    expect(parseRetryAfter('Tue, 01 Dec 2026 09:59:00 GMT', now)).toBe(0)
  })
})

describe('rate limit copy and Retry-After metadata', () => {
  it('uses the documented fallback without a valid Retry-After', () => {
    const feedback = normalizeError(new ApiError(429, body({ code: 'RATE_LIMITED' })))
    expect(feedback.kind).toBe('rate_limited')
    expect(feedback.retryAfterSeconds).toBeNull()
    expect(feedback.message).toBe('Too many attempts. Try again later.')
  })

  it('keeps a valid Retry-After and states the real wait', () => {
    const error = new ApiError(429, body({ code: 'RATE_LIMITED', message: '' }), {
      retryAfterSeconds: 30,
    })
    const feedback = normalizeError(error)
    expect(feedback.retryAfterSeconds).toBe(30)
    expect(feedback.retryAfterAt).toBeGreaterThan(Date.now())
    expect(feedback.message).toBe('Too many attempts. Try again in 30 seconds.')
  })
})

describe('requiresUserAction after reauthentication', () => {
  it('tells the user to submit again instead of claiming success or failure', () => {
    const error = new ApiError(401, body({ code: 'UNAUTHORIZED' }), { requiresUserAction: true })
    const feedback = normalizeError(error)
    expect(feedback.kind).toBe('unauthenticated')
    expect(feedback.requiresUserAction).toBe(true)
    expect(feedback.message).toContain('was not repeated')
  })
})

describe('ApiError constructor robustness', () => {
  it('does not throw on a non-object or hostile envelope', () => {
    const fromNull = new ApiError(500, null as unknown as ApiErrorBody)
    expect(fromNull.code).toBe('INTERNAL_ERROR')
    expect(fromNull.fieldErrors).toEqual([])
    expect(fromNull.message).toBe('Request failed')

    const fromString = new ApiError(500, 'raw body' as unknown as ApiErrorBody)
    expect(fromString.code).toBe('INTERNAL_ERROR')
    expect(fromString.message).toBe('Request failed')
  })

  it('does not carry a raw unsafe message in the error object itself', () => {
    const error = new ApiError(500, body({ message: 'pq: SELECT * FROM users' }))
    expect(error.message).not.toContain('SELECT')
  })

  it('keeps the documented signature: new ApiError(status, body)', () => {
    const error = new ApiError(404, body({ code: 'TASK_NOT_FOUND', message: 'Task not found' }))
    expect(error.status).toBe(404)
    expect(error.code).toBe('TASK_NOT_FOUND')
    expect(error.retryAfterSeconds).toBeNull()
    expect(error.requiresUserAction).toBe(false)
  })
})
