import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountScopeKey,
  announceTaskChanged,
  createTaskInvalidationMessage,
  isTaskInvalidationMessage,
  useTaskRevalidation,
  type TaskInvalidationChannel,
  type TaskInvalidationIds,
} from '@/features/boards/taskInvalidation'

class FakeChannel implements TaskInvalidationChannel {
  static instances: FakeChannel[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  posted: unknown[] = []
  closed = false
  name: string

  constructor(name: string) {
    this.name = name
    FakeChannel.instances.push(this)
  }

  postMessage(message: unknown) {
    this.posted.push(message)
  }

  close() {
    this.closed = true
  }

  /** Deliver a message as the browser would to another tab. */
  deliver(message: unknown) {
    this.onmessage?.({ data: message } as MessageEvent)
  }
}

function openChannel(name: string) {
  return new FakeChannel(name)
}

const scope = { boardUuid: 'board-1', moduleUuid: 'module-1' }

beforeEach(() => {
  FakeChannel.instances = []
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('task invalidation messages', () => {
  it('carries scoped identifiers only, never answers, flags or tokens', () => {
    const message = createTaskInvalidationMessage('account-1', {
      boardUuid: 'board-1',
      moduleUuid: 'module-1',
      taskUuid: 'task-1',
    })

    expect(message).not.toBeNull()
    expect(Object.keys(message!).sort()).toEqual(['boardUuid', 'moduleUuid', 'scope', 'taskUuid', 'v'])
    const serialized = JSON.stringify(message)
    expect(serialized).not.toContain('flag')
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('account-1')
  })

  it('refuses to build a message without an authenticated account', () => {
    expect(createTaskInvalidationMessage(null, scope)).toBeNull()
    expect(createTaskInvalidationMessage('', scope)).toBeNull()
  })

  it('derives a stable per-account scoping hint that is not the raw account id', () => {
    expect(accountScopeKey(null)).toBeNull()
    expect(accountScopeKey('')).toBeNull()
    expect(accountScopeKey('account-1')).toBe(accountScopeKey('account-1'))
    expect(accountScopeKey('account-1')).not.toBe(accountScopeKey('account-2'))
    expect(accountScopeKey('account-1')).not.toBe('account-1')
    expect(accountScopeKey('account-1')).toMatch(/^[0-9a-f]{8}$/)
  })

  it('rejects malformed, foreign and oversized payloads', () => {
    const valid = createTaskInvalidationMessage('account-1', { ...scope, taskUuid: 'task-1' })!

    expect(isTaskInvalidationMessage(valid)).toBe(true)
    expect(isTaskInvalidationMessage(null)).toBe(false)
    expect(isTaskInvalidationMessage('task-1')).toBe(false)
    expect(isTaskInvalidationMessage({ ...valid, v: 2 })).toBe(false)
    expect(isTaskInvalidationMessage({ ...valid, scope: undefined })).toBe(false)
    expect(isTaskInvalidationMessage({ ...valid, boardUuid: 42 })).toBe(false)
    expect(isTaskInvalidationMessage({ ...valid, taskUuid: 'x'.repeat(200) })).toBe(false)
    expect(isTaskInvalidationMessage({ ...valid, taskUuid: { uuid: 'task-1' } })).toBe(false)
  })

  it('announces only scoped ids on the shared channel and closes it again', () => {
    vi.stubGlobal('BroadcastChannel', function StubChannel(this: FakeChannel, name: string) {
      return new FakeChannel(name)
    })

    announceTaskChanged('account-1', { ...scope, taskUuid: 'task-1' })

    const channel = FakeChannel.instances[0]!
    expect(channel.name).toBe('actfb.tasks.v1')
    expect(channel.posted).toHaveLength(1)
    expect(isTaskInvalidationMessage(channel.posted[0])).toBe(true)
    expect(channel.closed).toBe(true)
    vi.unstubAllGlobals()
  })
})

describe('useTaskRevalidation', () => {
  function setup(options: {
    accountId?: () => string | null
    revalidate?: (ids: TaskInvalidationIds) => void
    now?: () => number
  } = {}) {
    const revalidate = vi.fn(options.revalidate ?? (() => {}))
    const accountId = options.accountId ?? (() => 'account-1')
    const revalidation = useTaskRevalidation({
      accountId,
      currentScope: () => scope,
      revalidate,
      minIntervalMs: 10_000,
      now: options.now ?? (() => 0),
      openChannel,
    })
    return { revalidate, revalidation }
  }

  it('revalidates the current scope when a same-account notification arrives', () => {
    const { revalidate, revalidation } = setup()
    const channel = FakeChannel.instances[0]!
    const message = createTaskInvalidationMessage('account-1', { ...scope, taskUuid: 'task-1' })!

    channel.deliver(message)

    expect(revalidate).toHaveBeenCalledWith({ ...scope, taskUuid: 'task-1' })
    revalidation.dispose()
  })

  it('ignores a message for the original scope once the authenticated account changed', () => {
    // The scope key still matches the identity captured at setup, so only the
    // identity check can reject this. That is the real boundary; the key is a
    // non-cryptographic hint that may collide.
    let account: string | null = 'account-1'
    const revalidate = vi.fn()
    const revalidation = useTaskRevalidation({
      accountId: () => account,
      currentScope: () => scope,
      revalidate,
      now: () => 0,
      openChannel,
    })
    const channel = FakeChannel.instances[0]!
    const message = createTaskInvalidationMessage('account-1', { ...scope, taskUuid: 'task-1' })!

    account = 'account-2'
    channel.deliver(message)
    expect(revalidate).not.toHaveBeenCalled()

    // And nothing revalidates after the switch, even on focus.
    window.dispatchEvent(new Event('focus'))
    expect(revalidate).not.toHaveBeenCalled()
    revalidation.dispose()
  })

  it('ignores foreign accounts, other modules and malformed payloads', () => {
    const { revalidate, revalidation } = setup()
    const channel = FakeChannel.instances[0]!

    channel.deliver(createTaskInvalidationMessage('account-2', scope))
    channel.deliver(createTaskInvalidationMessage('account-1', { boardUuid: 'board-1', moduleUuid: 'module-2' }))
    channel.deliver({ v: 1, scope: 'deadbeef', boardUuid: 'board-1', moduleUuid: 'module-1' })
    channel.deliver('nonsense')

    expect(revalidate).not.toHaveBeenCalled()
    revalidation.dispose()
  })

  it('coalesces focus revalidation and stops when the account changed', () => {
    let account: string | null = 'account-1'
    let clock = 0
    const { revalidate, revalidation } = setup({ accountId: () => account, now: () => clock })

    revalidation.revalidateFromFocus()
    expect(revalidate).toHaveBeenCalledTimes(1)

    clock = 1_000
    revalidation.revalidateFromFocus()
    expect(revalidate).toHaveBeenCalledTimes(1)

    clock = 20_000
    revalidation.revalidateFromFocus()
    expect(revalidate).toHaveBeenCalledTimes(2)

    account = null
    clock = 40_000
    revalidation.revalidateFromFocus()
    expect(revalidate).toHaveBeenCalledTimes(2)

    account = 'account-2'
    clock = 60_000
    revalidation.revalidateFromFocus()
    expect(revalidate).toHaveBeenCalledTimes(2)

    revalidation.dispose()
  })

  it('listens to window focus and document visibility, and removes both on dispose', () => {
    const { revalidate, revalidation } = setup({ now: () => 0 })
    const removeWindow = vi.spyOn(window, 'removeEventListener')
    const removeDocument = vi.spyOn(document, 'removeEventListener')

    window.dispatchEvent(new Event('focus'))
    expect(revalidate).toHaveBeenCalledTimes(1)

    document.dispatchEvent(new Event('visibilitychange'))
    expect(revalidate).toHaveBeenCalledTimes(1)

    revalidation.dispose()

    expect(FakeChannel.instances[0]!.closed).toBe(true)
    expect(FakeChannel.instances[0]!.onmessage).toBeNull()
    expect(removeWindow).toHaveBeenCalledWith('focus', expect.any(Function))
    expect(removeDocument).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })

  it('never revalidates while the tab is hidden or anonymous', () => {
    const revalidate = vi.fn()
    const revalidation = useTaskRevalidation({
      accountId: () => 'account-1',
      currentScope: () => scope,
      revalidate,
      now: () => 0,
      visible: () => false,
      openChannel,
    })

    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))

    expect(revalidate).not.toHaveBeenCalled()
    revalidation.dispose()
  })

  it('survives an environment without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const revalidate = vi.fn()
    const revalidation = useTaskRevalidation({
      accountId: () => 'account-1',
      currentScope: () => scope,
      revalidate,
      now: () => 0,
    })

    window.dispatchEvent(new Event('focus'))

    expect(revalidate).toHaveBeenCalledTimes(1)
    revalidation.dispose()
    vi.unstubAllGlobals()
  })
})
