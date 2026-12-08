import { isApiError, isNetworkError } from '@/shared/api/errors'

export type OperatorFailureKind = 'disabled' | 'forbidden' | 'network' | 'error'

/**
 * Classify a failed platform-admin read for presentation only.
 *
 * A deployment reports an unavailable capability with the explicit
 * `FEATURE_DISABLED` code and nothing else. A 404 stays a real error: it can be
 * a wrong route, a missing record or contract drift and must never be rendered
 * as "feature off". Authorization (403) and transport failures stay separate so
 * an operator can tell a permission problem from an outage.
 */
export function operatorFailureKind(error: unknown): OperatorFailureKind {
  if (isNetworkError(error)) return 'network'
  if (isApiError(error)) {
    if (error.code === 'FEATURE_DISABLED') return 'disabled'
    if (error.status === 403) return 'forbidden'
  }
  return 'error'
}
