import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '@/shared/api/errors'
import { operatorFailureKind } from './operatorErrors'

function apiError(status: number, code: string): ApiError {
  return new ApiError(status, {
    code,
    message: 'Request failed',
    path: '/api/v2/admin',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-operator',
  })
}

describe('operatorFailureKind', () => {
  it('treats only the explicit FEATURE_DISABLED code as a disabled capability', () => {
    expect(operatorFailureKind(apiError(503, 'FEATURE_DISABLED'))).toBe('disabled')
    expect(operatorFailureKind(apiError(200, 'FEATURE_DISABLED'))).toBe('disabled')
  })

  it('never infers a disabled capability from a 404', () => {
    expect(operatorFailureKind(apiError(404, 'NOT_FOUND'))).toBe('error')
    expect(operatorFailureKind(apiError(404, 'FEATURE_DISABLED'))).toBe('disabled')
  })

  it('keeps forbidden, network and unexpected failures separate', () => {
    expect(operatorFailureKind(apiError(403, 'FORBIDDEN'))).toBe('forbidden')
    expect(operatorFailureKind(apiError(401, 'UNAUTHORIZED'))).toBe('error')
    expect(operatorFailureKind(apiError(500, 'INTERNAL_ERROR'))).toBe('error')
    expect(operatorFailureKind(new NetworkError())).toBe('network')
    expect(operatorFailureKind(new Error('boom'))).toBe('error')
  })
})
