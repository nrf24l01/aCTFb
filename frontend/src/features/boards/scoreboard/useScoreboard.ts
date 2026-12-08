import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { createStaleRevalidator } from '@/features/boards/scoreboard/freshness'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import type { Board, ScoreboardItem, ScoreboardResponse } from '@/shared/types/api'

export interface ScoreboardSource {
  boardUuid: ComputedRef<string>
}

export type ScoreboardLoadMode = 'initial' | 'refresh'

const isRatingHidden = (error: unknown): boolean =>
  isApiError(error) && error.code === 'RATING_HIDDEN'

const isBoardAccessDenied = (error: unknown): boolean =>
  isApiError(error) && (error.code === 'BOARD_ACCESS_DENIED' || error.code === 'FORBIDDEN')

const isBoardMissing = (error: unknown): boolean =>
  isApiError(error) && (error.code === 'BOARD_NOT_FOUND' || error.status === 404)

const isUnauthorized = (error: unknown): boolean => isApiError(error) && error.status === 401

/**
 * Authorized scoreboard loading for the participant scoreboard page.
 *
 * Only the canonical ranking contract is used here: `ScoreboardResponse.items`
 * (server order and `place`) plus `getMyScoreboardEntry` for the caller's own
 * subject. The additive matrix is loaded separately by `useScoreboardMatrix`;
 * history and trends stay absent because the backend cannot reconstruct them.
 *
 * Route/account/unmount generations discard stale responses, and a denial,
 * hidden rating, sign-out or account switch clears previously loaded private
 * content instead of leaving one account's ranking on screen.
 */
export function useScoreboard({ boardUuid }: ScoreboardSource) {
  const { state: session } = useSession()

  const board = ref<Board | null>(null)
  const items = ref<ScoreboardItem[]>([])
  const updatedAt = ref<string | null>(null)
  const ownEntry = ref<ScoreboardItem | null>(null)
  const ownError = ref<unknown>(null)
  const loading = ref(true)
  const refreshing = ref(false)
  const error = ref<unknown>(null)
  const hidden = ref(false)
  const boardUnavailable = ref(false)
  const signedOut = ref(false)
  const notJoined = ref(false)

  let generation = 0
  let disposed = false
  let started = false

  function clearRanking() {
    items.value = []
    updatedAt.value = null
    ownEntry.value = null
    ownError.value = null
  }

  function clearAll() {
    board.value = null
    clearRanking()
    error.value = null
    hidden.value = false
    boardUnavailable.value = false
    signedOut.value = false
    notJoined.value = false
  }

  function isStale(gen: number, boardAtRequest: string): boolean {
    return disposed || gen !== generation || boardUuid.value !== boardAtRequest
  }

  async function load(mode: ScoreboardLoadMode = 'initial') {
    const gen = ++generation
    const boardAtRequest = boardUuid.value
    if (mode === 'initial') {
      clearAll()
      loading.value = true
    } else {
      // A manual update keeps the last successful ranking visible until the
      // server answers; it never blanks the table on a transient failure.
      refreshing.value = true
    }
    error.value = null
    ownError.value = null
    hidden.value = false
    boardUnavailable.value = false
    signedOut.value = false
    notJoined.value = false

    try {
      const loadedBoard = await boardsApi.getBoard(boardAtRequest)
      if (isStale(gen, boardAtRequest)) return
      board.value = loadedBoard
      if (loadedBoard.rating.visibility === 'HIDDEN') {
        // The board policy is authoritative: drop any ranking that was loaded
        // before the organizer hid it.
        clearRanking()
        hidden.value = true
        return
      }

      let loadedScoreboard: ScoreboardResponse
      try {
        loadedScoreboard = await boardsApi.getScoreboard(boardAtRequest)
      } catch (caught) {
        if (isStale(gen, boardAtRequest)) return
        if (isRatingHidden(caught)) {
          clearRanking()
          hidden.value = true
          return
        }
        if (isUnauthorized(caught)) {
          clearRanking()
          signedOut.value = true
          return
        }
        if (isBoardAccessDenied(caught) || isBoardMissing(caught)) {
          clearRanking()
          boardUnavailable.value = true
          return
        }
        throw caught
      }
      if (isStale(gen, boardAtRequest)) return
      items.value = loadedScoreboard.items
      updatedAt.value = loadedScoreboard.updatedAt
      revalidator.markLoaded()

      try {
        const loadedOwn = await boardsApi.getMyScoreboardEntry(boardAtRequest)
        if (isStale(gen, boardAtRequest)) return
        ownEntry.value = loadedOwn
      } catch (caught) {
        if (isStale(gen, boardAtRequest)) return
        ownEntry.value = null
        if (isRatingHidden(caught)) {
          clearRanking()
          hidden.value = true
          return
        }
        // A signed-in reader of a public board is not a participant yet; the
        // ranking is still real, only the own place does not exist.
        if (isBoardAccessDenied(caught)) {
          notJoined.value = true
          return
        }
        // A transport or server failure is not a zero score. Keep the ranking
        // and report the own entry as unavailable.
        ownError.value = caught
      }
    } catch (caught) {
      if (isStale(gen, boardAtRequest)) return
      if (isRatingHidden(caught)) {
        clearRanking()
        hidden.value = true
        return
      }
      if (isUnauthorized(caught)) {
        clearRanking()
        signedOut.value = true
        return
      }
      if (isBoardAccessDenied(caught) || isBoardMissing(caught)) {
        clearRanking()
        boardUnavailable.value = true
        return
      }
      error.value = caught
    } finally {
      if (!isStale(gen, boardAtRequest)) {
        loading.value = false
        refreshing.value = false
      }
    }
  }

  function refresh() {
    return load('refresh')
  }

  /**
   * A scoreboard is only re-read when it is already loaded and older than the
   * threshold, on visibility/focus/online. Repeated signals coalesce while a
   * request runs, and a hidden rating, denial or signed-out state never
   * re-reads. There is no interval and no "live" claim.
   */
  const revalidator = createStaleRevalidator({
    canRevalidate: () =>
      updatedAt.value !== null && !hidden.value && !signedOut.value && !boardUnavailable.value,
    isBusy: () => loading.value || refreshing.value,
    onRevalidate: () => {
      void load('refresh')
    },
  })

  // Session identity, not just the status: switching accounts must never keep
  // the previous account's own place or ranking.
  const accountKey = computed(() =>
    session.status === 'authenticated' ? `user:${session.user?.uuid ?? 'unknown'}` : session.status,
  )

  watch(
    accountKey,
    (next, previous) => {
      if (!started || next === previous) return
      // Supersede anything still in flight: a response for the previous
      // session must not repopulate the page after it was cleared.
      generation += 1
      clearAll()
      if (next.startsWith('user:')) {
        void load('initial')
        return
      }
      loading.value = false
      refreshing.value = false
      // The scoreboard endpoints require a session; a signed-out reader gets
      // an explicit sign-in state instead of an empty ranking.
      signedOut.value = true
    },
    { flush: 'sync' },
  )

  watch(
    boardUuid,
    () => {
      started = true
      void load('initial')
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    disposed = true
    generation += 1
    revalidator.dispose()
  })

  return {
    board,
    items,
    updatedAt,
    ownEntry,
    ownError,
    loading,
    refreshing,
    error,
    hidden,
    boardUnavailable,
    signedOut,
    notJoined,
    load,
    refresh,
  }
}
