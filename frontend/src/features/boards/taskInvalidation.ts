import { getCurrentInstance, onBeforeUnmount } from 'vue'

/**
 * Cross-tab task invalidation.
 *
 * A submission in another tab is only a hint: the receiving tab revalidates an
 * authorized read. Only scoped identifiers travel between tabs — never flags,
 * answers, reports, access tokens or user data — and the channel is scoped by
 * the authenticated account so a different principal cannot invalidate state.
 */
export const TASK_INVALIDATION_CHANNEL = 'actfb.tasks.v1'

/** Focus/visibility revalidation is coalesced so alt-tabbing cannot poll. */
export const FOCUS_REVALIDATE_INTERVAL_MS = 15_000

const MAX_ID_LENGTH = 64
const SCOPE_PATTERN = /^[0-9a-f]{8}$/

export interface TaskInvalidationIds {
  boardUuid: string
  moduleUuid: string
  taskUuid?: string
}

export interface TaskInvalidationMessage extends TaskInvalidationIds {
  v: 1
  scope: string
}

export interface TaskInvalidationChannel {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage(message: unknown): void
  close(): void
}

/**
 * Stable per-account scoping key.
 *
 * This is deliberately NOT a security boundary and NOT a session generation:
 * FNV-1a is non-cryptographic and can collide. It only keeps the raw account id
 * out of cross-tab messages and lets unrelated traffic be ignored cheaply. The
 * actual authority is the authenticated identity captured when the listener is
 * created — every message and focus signal is dropped as soon as the current
 * account differs from that identity, regardless of the key.
 */
export function accountScopeKey(accountId: string | null | undefined): string | null {
  const id = accountId?.trim()
  if (!id) return null
  // FNV-1a: stable across tabs, no crypto dependency, not reversible to the id.
  let hash = 0x811c9dc5
  const value = `actfb.task-scope:${id}`
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function isScopedId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
}

export function createTaskInvalidationMessage(
  accountId: string | null | undefined,
  ids: TaskInvalidationIds,
): TaskInvalidationMessage | null {
  const scope = accountScopeKey(accountId)
  if (!scope) return null
  if (!isScopedId(ids.boardUuid) || !isScopedId(ids.moduleUuid)) return null
  const message: TaskInvalidationMessage = {
    v: 1,
    scope,
    boardUuid: ids.boardUuid,
    moduleUuid: ids.moduleUuid,
  }
  if (ids.taskUuid !== undefined) {
    if (!isScopedId(ids.taskUuid)) return null
    message.taskUuid = ids.taskUuid
  }
  return message
}

export function isTaskInvalidationMessage(value: unknown): value is TaskInvalidationMessage {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  if (candidate.v !== 1) return false
  if (typeof candidate.scope !== 'string' || !SCOPE_PATTERN.test(candidate.scope)) return false
  if (!isScopedId(candidate.boardUuid) || !isScopedId(candidate.moduleUuid)) return false
  if (candidate.taskUuid !== undefined && !isScopedId(candidate.taskUuid)) return false
  return true
}

function openBroadcastChannel(name: string): TaskInvalidationChannel | null {
  if (typeof BroadcastChannel === 'undefined' || typeof BroadcastChannel !== 'function') return null
  try {
    return new BroadcastChannel(name) as TaskInvalidationChannel
  } catch {
    // Unsupported or blocked channel: focus revalidation still covers the case.
    return null
  }
}

/**
 * Fire-and-forget notification after a canonical mutation. The channel is
 * short-lived so a submit never leaves a listener behind.
 */
export function announceTaskChanged(
  accountId: string | null | undefined,
  ids: TaskInvalidationIds,
  openChannel: (name: string) => TaskInvalidationChannel | null = openBroadcastChannel,
): void {
  const message = createTaskInvalidationMessage(accountId, ids)
  if (!message) return
  const channel = openChannel(TASK_INVALIDATION_CHANNEL)
  if (!channel) return
  try {
    channel.postMessage(message)
  } finally {
    channel.close()
  }
}

export interface TaskRevalidationOptions {
  accountId: () => string | null | undefined
  currentScope: () => { boardUuid: string; moduleUuid: string } | null
  revalidate: (ids: TaskInvalidationIds) => void | Promise<void>
  minIntervalMs?: number
  now?: () => number
  visible?: () => boolean
  openChannel?: (name: string) => TaskInvalidationChannel | null
}

export interface TaskRevalidation {
  /** Manual entry point used by tests and by explicit UI refresh actions. */
  revalidateFromFocus: (force?: boolean) => void
  dispose: () => void
}

/**
 * Revalidates the current module when another tab reports a submission, or
 * when the tab becomes visible again. The account captured at setup is the
 * only identity allowed to invalidate, so a logout/account switch in another
 * tab cannot refresh this tab's protected data.
 */
export function useTaskRevalidation(options: TaskRevalidationOptions): TaskRevalidation {
  const now = options.now ?? (() => Date.now())
  const visible = options.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  const minInterval = options.minIntervalMs ?? FOCUS_REVALIDATE_INTERVAL_MS
  const openChannel = options.openChannel ?? openBroadcastChannel
  const owner = options.accountId()
  const channel = owner ? openChannel(TASK_INVALIDATION_CHANNEL) : null
  // The first focus/visibility signal after mount always revalidates.
  let lastRevalidatedAt = Number.NEGATIVE_INFINITY
  let disposed = false

  function isCurrentAccount(): boolean {
    if (!owner) return false
    return options.accountId() === owner
  }

  function run(ids: TaskInvalidationIds) {
    if (disposed || !isCurrentAccount()) return
    const scope = options.currentScope()
    if (!scope) return
    if (scope.boardUuid !== ids.boardUuid || scope.moduleUuid !== ids.moduleUuid) return
    lastRevalidatedAt = now()
    void options.revalidate(ids)
  }

  function revalidateFromFocus(force = false) {
    if (disposed || !isCurrentAccount() || !visible()) return
    if (!force && now() - lastRevalidatedAt < minInterval) return
    const scope = options.currentScope()
    if (!scope) return
    lastRevalidatedAt = now()
    void options.revalidate({ ...scope })
  }

  function handleMessage(event: MessageEvent) {
    if (disposed || !isCurrentAccount()) return
    if (!isTaskInvalidationMessage(event.data)) return
    if (event.data.scope !== accountScopeKey(options.accountId())) return
    const ids: TaskInvalidationIds = {
      boardUuid: event.data.boardUuid,
      moduleUuid: event.data.moduleUuid,
    }
    if (event.data.taskUuid) ids.taskUuid = event.data.taskUuid
    run(ids)
  }

  if (channel) channel.onmessage = handleMessage

  function onFocus() {
    revalidateFromFocus()
  }

  function onVisibilityChange() {
    if (visible()) revalidateFromFocus()
  }

  if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange)

  function dispose() {
    if (disposed) return
    disposed = true
    if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange)
    if (channel) {
      channel.onmessage = null
      channel.close()
    }
  }

  if (getCurrentInstance()) onBeforeUnmount(dispose)

  return { revalidateFromFocus, dispose }
}
