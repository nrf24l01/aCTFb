import { watch } from 'vue'
import { useSession } from '@/features/auth/session'
import type { Board, Module } from '@/shared/types/api'

/**
 * Bounded, non-secret resume hint for the participant "Continue working" entry.
 *
 * Only the latest module per board is stored, under an account-scoped key, with
 * a schema version and an optional visit timestamp. Board/module UUIDs are
 * hints, never an access grant: every caller revalidates them against the
 * server before showing a link. Flags, answers, task identifiers, join codes and
 * tokens are never written here.
 */
export const RECENT_MODULES_STORAGE_KEY = 'actfb.recent-modules.v1'
export const RECENT_MODULES_LIMIT = 20
export const RECENT_MODULES_VERSION = 1

/**
 * Strict UUID shape (any assigned version, RFC 4122 variant). Anything else —
 * a slug, a path, an id with separators or an injected value — is rejected
 * instead of being trusted as a stored identifier.
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface RecentModuleEntry {
  boardUuid: string
  moduleUuid: string
  /** ISO timestamp of the last validated participant visit; never required. */
  visitedAt?: string
}

export interface RecentModulesStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * localStorage can be absent (SSR/tests) or throw on access (private mode,
 * blocked cookies). Every caller treats that as "no history" instead of failing
 * to render the catalog or board.
 */
export function getRecentModulesStorage(): RecentModulesStorage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage
  } catch {
    return null
  }
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function storageKey(accountUuid: string): string {
  return `${RECENT_MODULES_STORAGE_KEY}.${accountUuid}`
}

function isVisitedAt(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

/**
 * Defensive parse: a malformed payload yields no history at all, one malformed
 * entry is skipped, an invalid optional timestamp is dropped while the entry
 * keeps its value. A board appears at most once; order is newest first.
 */
function parseEntries(raw: string | null): RecentModuleEntry[] {
  if (!raw) return []
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return []
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return []
  const record = payload as { version?: unknown; modules?: unknown }
  if (record.version !== RECENT_MODULES_VERSION || !Array.isArray(record.modules)) return []

  const entries: RecentModuleEntry[] = []
  const seenBoards = new Set<string>()
  for (const item of record.modules) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const { boardUuid, moduleUuid, visitedAt } = item as Record<string, unknown>
    if (!isUuid(boardUuid) || !isUuid(moduleUuid)) continue
    if (seenBoards.has(boardUuid)) continue
    seenBoards.add(boardUuid)
    const entry: RecentModuleEntry = { boardUuid, moduleUuid }
    if (isVisitedAt(visitedAt)) entry.visitedAt = visitedAt
    entries.push(entry)
    if (entries.length >= RECENT_MODULES_LIMIT) break
  }
  return entries
}

export function readRecentModules(
  accountUuid: string,
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): RecentModuleEntry[] {
  if (!storage || !isUuid(accountUuid)) return []
  try {
    return parseEntries(storage.getItem(storageKey(accountUuid)))
  } catch {
    return []
  }
}

/**
 * Stores the latest module of one board for one account. The previous entry for
 * that board is replaced, older entries keep their order and the list is capped
 * at RECENT_MODULES_LIMIT. Invalid identifiers are never written.
 */
export function recordRecentModule(
  input: {
    accountUuid: string
    boardUuid: string
    moduleUuid: string
    visitedAt?: string
  },
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): void {
  if (!storage) return
  const { accountUuid, boardUuid, moduleUuid } = input
  if (!isUuid(accountUuid) || !isUuid(boardUuid) || !isUuid(moduleUuid)) return

  const visitedAt = isVisitedAt(input.visitedAt) ? input.visitedAt : new Date().toISOString()
  const modules = [
    { boardUuid, moduleUuid, visitedAt },
    ...readRecentModules(accountUuid, storage).filter((entry) => entry.boardUuid !== boardUuid),
  ].slice(0, RECENT_MODULES_LIMIT)

  try {
    storage.setItem(
      storageKey(accountUuid),
      JSON.stringify({ version: RECENT_MODULES_VERSION, modules }),
    )
  } catch {
    // A read-only or full storage keeps the resume hint for this session only.
  }
}

/** Newest hint overall, or the newest hint of one board when a board is given. */
export function readLatestRecentModule(
  accountUuid: string,
  boardUuid?: string | null,
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): RecentModuleEntry | null {
  const entries = readRecentModules(accountUuid, storage)
  if (!boardUuid) return entries[0] ?? null
  return entries.find((entry) => entry.boardUuid === boardUuid) ?? null
}

/** Drops the stored module of one board, e.g. after a revoked/closed target. */
export function clearRecentModule(
  accountUuid: string,
  boardUuid: string,
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): void {
  if (!storage || !isUuid(accountUuid) || !isUuid(boardUuid)) return
  const remaining = readRecentModules(accountUuid, storage).filter(
    (entry) => entry.boardUuid !== boardUuid,
  )
  try {
    if (remaining.length === 0) {
      storage.removeItem(storageKey(accountUuid))
      return
    }
    storage.setItem(
      storageKey(accountUuid),
      JSON.stringify({ version: RECENT_MODULES_VERSION, modules: remaining }),
    )
  } catch {
    // Storage failures leave the hint in place; it is only ever a hint.
  }
}

/** Removes the whole account key, used when that principal signs out or switches. */
export function clearRecentModules(
  accountUuid: string,
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): void {
  if (!storage || !isUuid(accountUuid)) return
  try {
    storage.removeItem(storageKey(accountUuid))
  } catch {
    // Nothing to do: an unreadable key is already treated as no history.
  }
}

export interface ParticipantModuleVisit {
  status: string
  accountUuid?: string | null
  board: Pick<Board, 'uuid' | 'joined' | 'preview' | 'canParticipate'>
  module: Pick<Module, 'uuid' | 'boardUuid' | 'status' | 'preview' | 'canParticipate'>
}

/**
 * Records only a real, successful participant module read: authenticated,
 * joined membership, no staff preview, live participation eligibility and an
 * active module. Staff previews, denied reads and closed modules never write.
 */
export function recordParticipantModuleVisit(
  input: ParticipantModuleVisit,
  storage: RecentModulesStorage | null = getRecentModulesStorage(),
): void {
  if (input.status !== 'authenticated' || !input.accountUuid) return
  const { board, module } = input
  if (board.joined !== true || board.preview === true || board.canParticipate === false) return
  if (module.boardUuid !== board.uuid) return
  if (module.preview === true || module.canParticipate === false) return
  if (module.status !== 'ACTIVE') return
  recordRecentModule(
    {
      accountUuid: input.accountUuid,
      boardUuid: board.uuid,
      moduleUuid: module.uuid,
    },
    storage,
  )
}

/**
 * Shell lifecycle: the resume hint belongs to the principal that created it.
 * It is cleared when that principal explicitly signs out or a different account
 * takes over. A bootstrap `unknown`/`loading` status or a transient
 * `unavailable` session never clears anything, and the same account keeps its
 * hint across reloads. The watcher is owned by the calling component scope.
 */
export function useRecentModuleLifecycle(): void {
  const { state } = useSession()
  let confirmedAccount: string | null = null

  watch(
    [() => state.status, () => state.user?.uuid],
    ([status, uuid]) => {
      if (status === 'authenticated' && uuid) {
        if (confirmedAccount && confirmedAccount !== uuid) clearRecentModules(confirmedAccount)
        confirmedAccount = uuid
        return
      }
      if (status === 'anonymous') {
        if (confirmedAccount) clearRecentModules(confirmedAccount)
        confirmedAccount = null
      }
      // 'unknown', 'loading' and 'unavailable' are not proof of an account
      // change, so the last confirmed principal and its hint are preserved.
    },
    { immediate: true },
  )
}
