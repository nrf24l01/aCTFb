/**
 * Scoped revalidation for scoreboard data.
 *
 * The scoreboard is not "live": the server publishes no event stream, so the UI
 * must never claim freshness it does not have. Instead, an already-loaded
 * authorized view is re-read at most once when the page becomes visible, gains
 * focus or reconnects, and only when the last successful load is older than
 * `minAgeMs`. Repeated focus/visibility signals coalesce because an in-flight
 * request blocks a second one, and an offline browser never triggers a request
 * that is known to fail. There is no interval and no background polling.
 */
export const REVALIDATE_AFTER_MS = 60_000

export interface StaleRevalidatorOptions {
  /** Minimum age of the last successful load before a focus revalidation. */
  minAgeMs?: number
  /** False while the view may not re-read (hidden rating, denial, signed out). */
  canRevalidate: () => boolean
  /** True while a request is already running. */
  isBusy: () => boolean
  /** Start the scoped re-read. Must not be called while `isBusy()` is true. */
  onRevalidate: () => void
}

export interface StaleRevalidator {
  /** Record a successful load so a stale check has a real baseline. */
  markLoaded: (now?: number) => void
  /** Manual entry point, e.g. after an explicit retry. */
  revalidate: (options?: { force?: boolean }) => void
  dispose: () => void
}

export function createStaleRevalidator({
  minAgeMs = REVALIDATE_AFTER_MS,
  canRevalidate,
  isBusy,
  onRevalidate,
}: StaleRevalidatorOptions): StaleRevalidator {
  let lastLoadedAt = 0
  let disposed = false

  function revalidate({ force = false }: { force?: boolean } = {}): void {
    if (disposed) return
    if (!canRevalidate()) return
    if (isBusy()) return
    if (!force && Date.now() - lastLoadedAt < minAgeMs) return
    // A browser that reports offline is a hint, not proof; it is still enough to
    // avoid a request that cannot succeed. The online event re-reads afterwards.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    onRevalidate()
  }

  function onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    revalidate()
  }

  function onFocus(): void {
    revalidate()
  }

  function onOnline(): void {
    // Reconnecting is a new fact about the network, not a timer tick, so the
    // age threshold does not apply.
    revalidate({ force: true })
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
  }

  return {
    markLoaded(now = Date.now()) {
      lastLoadedAt = now
    },
    revalidate,
    dispose() {
      if (disposed) return
      disposed = true
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus)
        window.removeEventListener('online', onOnline)
      }
    },
  }
}
