import { afterEach, expect, it, vi } from 'vitest'
import { publishSessionInvalidation, subscribeSessionInvalidation, withSessionLock } from './sessionCoordination'

afterEach(() => vi.unstubAllGlobals())

it('serializes cookie operations through the same browser lock', async () => {
  const request = vi.fn(async (_name: string, operation: () => Promise<unknown>) => operation())
  vi.stubGlobal('navigator', { locks: { request } })
  expect(await withSessionLock(async () => 'done')).toBe('done')
  expect(request).toHaveBeenCalledWith('actfb.auth-cookie.v1', expect.any(Function))
})

it('runs once without Web Locks instead of replaying operations', async () => {
  vi.stubGlobal('navigator', {})
  const operation = vi.fn(async () => 'done')
  expect(await withSessionLock(operation)).toBe('done')
  expect(operation).toHaveBeenCalledTimes(1)
})

it('does not retry a cookie write if the browser lock rejects', async () => {
  vi.stubGlobal('navigator', { locks: { request: vi.fn().mockRejectedValue(new Error('Lock unavailable')) } })
  const operation = vi.fn(async () => 'done')
  await expect(withSessionLock(operation)).rejects.toThrow('Lock unavailable')
  expect(operation).not.toHaveBeenCalled()
})

it('falls back to nonsecret storage events when BroadcastChannel is unavailable', () => {
  vi.stubGlobal('BroadcastChannel', undefined)
  const listener = vi.fn()
  const dispose = subscribeSessionInvalidation(listener)
  const event = { v: 1, type: 'signed-out', source: 'other-context', id: 'one-invalidation' }
  const storage = () => window.dispatchEvent(new StorageEvent('storage', {
    key: 'actfb.auth-lifecycle.v1', newValue: JSON.stringify(event),
  }))
  storage()
  storage()
  expect(listener).toHaveBeenCalledTimes(1)
  expect(listener).toHaveBeenCalledWith('signed-out')
  dispose()
  storage()
  expect(listener).toHaveBeenCalledTimes(1)
  publishSessionInvalidation('signed-out')
  expect(localStorage.getItem('actfb.auth-lifecycle.v1')).toBeNull()
})

it('broadcasts only lifecycle invalidation, never credentials or content', () => {
  const messages: unknown[] = []
  const instances: Array<{ onmessage: ((event: { data: unknown }) => void) | null; close: ReturnType<typeof vi.fn> }> = []
  vi.stubGlobal('BroadcastChannel', class {
    onmessage = null
    close = vi.fn()
    constructor() { instances.push(this) }
    postMessage(data: unknown) { messages.push(data) }
  })
  const listener = vi.fn()
  const dispose = subscribeSessionInvalidation(listener)
  publishSessionInvalidation('signed-out')
  expect(messages).toEqual([{ v: 1, type: 'signed-out', source: expect.any(String), id: expect.any(String) }])
  instances[0]!.onmessage!({ data: messages[0] })
  expect(listener).not.toHaveBeenCalled()
  instances[0]!.onmessage!({ data: { v: 1, type: 'identity-changed', source: 'other-context', id: 'remote-event' } })
  expect(listener).toHaveBeenCalledWith('identity-changed')
  instances[0]!.onmessage!({ data: { v: 1, type: 'identity-changed', source: 'other-context', id: 'other-event', token: 'not-allowed' } })
  expect(listener).toHaveBeenCalledTimes(1)
  dispose()
  expect(instances[0]!.close).toHaveBeenCalledOnce()
})
