import { afterEach, describe, expect, it, vi } from 'vitest'
import { REVALIDATE_AFTER_MS, createStaleRevalidator } from '@/features/boards/scoreboard/freshness'

function createHarness(overrides: Partial<Parameters<typeof createStaleRevalidator>[0]> = {}) {
  const state = { allowed: true, busy: false, calls: 0 }
  const revalidator = createStaleRevalidator({
    canRevalidate: () => state.allowed,
    isBusy: () => state.busy,
    onRevalidate: () => {
      state.calls += 1
    },
    ...overrides,
  })
  return { state, revalidator }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('scoreboard stale revalidation', () => {
  it('does not re-read a fresh view on focus', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)

    window.dispatchEvent(new Event('focus'))
    expect(state.calls).toBe(0)
    revalidator.dispose()
  })

  it('re-reads once when a stale view regains focus or visibility', () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)

    now.mockReturnValue(1_000_000 + REVALIDATE_AFTER_MS + 1)
    window.dispatchEvent(new Event('focus'))
    expect(state.calls).toBe(1)

    document.dispatchEvent(new Event('visibilitychange'))
    expect(state.calls).toBe(2)
    revalidator.dispose()
  })

  it('coalesces repeated signals while a request is already running', () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)

    now.mockReturnValue(1_000_000 + REVALIDATE_AFTER_MS + 1)
    state.busy = true
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(state.calls).toBe(0)

    state.busy = false
    window.dispatchEvent(new Event('focus'))
    expect(state.calls).toBe(1)
    revalidator.dispose()
  })

  it('never re-reads a hidden, denied or signed-out view', () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)

    now.mockReturnValue(1_000_000 + REVALIDATE_AFTER_MS + 1)
    state.allowed = false
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(state.calls).toBe(0)
    revalidator.dispose()
  })

  it('skips a request while the browser reports offline and re-reads on reconnect', () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    now.mockReturnValue(1_000_000 + REVALIDATE_AFTER_MS + 1)
    window.dispatchEvent(new Event('focus'))
    expect(state.calls).toBe(0)

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
    expect(state.calls).toBe(1)
    revalidator.dispose()
  })

  it('removes its listeners on dispose', () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const { state, revalidator } = createHarness()
    revalidator.markLoaded(1_000_000)
    now.mockReturnValue(1_000_000 + REVALIDATE_AFTER_MS + 1)

    revalidator.dispose()
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(state.calls).toBe(0)
  })
})
