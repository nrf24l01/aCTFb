/** Coordinate HttpOnly-cookie mutations, without sharing tokens or user data. */
const CHANNEL = 'actfb.auth-lifecycle.v1'
// Per-context nonce, not an account/session identifier. Separate channel
// objects in the same tab also receive each other's messages.
const source = crypto.randomUUID()
export type SessionInvalidation = 'signed-out' | 'identity-changed'

export function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('actfb.auth-cookie.v1', operation)
  }
  // Unsupported browsers retain per-context single-flight. Never retry a write
  // after a failed lock/operation: the server outcome may already be committed.
  return operation()
}

function openChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel !== 'function') return null
  try { return new BroadcastChannel(CHANNEL) } catch { return null }
}

export function publishSessionInvalidation(type: SessionInvalidation): void {
  const message = { v: 1, type, source, id: crypto.randomUUID() }
  const channel = openChannel()
  if (channel) {
    try { channel.postMessage(message) } catch { /* Try the storage transport below. */ } finally { channel.close() }
  }
  // Storage is an invalidation transport only. No account IDs, tokens, drafts
  // or other credential values are written, and the marker is removed at once.
  try {
    localStorage.setItem(CHANNEL, JSON.stringify(message))
    localStorage.removeItem(CHANNEL)
  } catch { /* Disabled storage: BroadcastChannel still works where available. */ }
}

export function subscribeSessionInvalidation(listener: (type: SessionInvalidation) => void): () => void {
  const channel = openChannel()
  const seen = new Set<string>()
  function receive(data: unknown) {
    if (!data || typeof data !== 'object') return
    const event = data as Record<string, unknown>
    if (Object.keys(event).length !== 4 || event.v !== 1) return
    if (typeof event.source !== 'string' || !event.source || event.source.length > 64 || event.source === source) return
    if (typeof event.id !== 'string' || !event.id || event.id.length > 64 || seen.has(event.id)) return
    if (event.type !== 'signed-out' && event.type !== 'identity-changed') return
    seen.add(event.id)
    if (seen.size > 32) seen.delete(seen.values().next().value!)
    listener(event.type)
  }
  if (channel) channel.onmessage = ({ data }: MessageEvent<unknown>) => receive(data)
  function storage(event: StorageEvent) {
    if (event.key !== CHANNEL || !event.newValue) return
    try { receive(JSON.parse(event.newValue)) } catch { /* Ignore malformed external events. */ }
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', storage)
  return () => {
    if (channel) { channel.onmessage = null; channel.close() }
    if (typeof window !== 'undefined') window.removeEventListener('storage', storage)
    seen.clear()
  }
}
