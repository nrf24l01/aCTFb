import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { createStaleRevalidator } from '@/features/boards/scoreboard/freshness'
import { MATRIX_COLUMN_LIMIT, MATRIX_ROW_LIMIT } from '@/features/boards/scoreboard/matrix'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import type { ScoreboardMatrixResponse } from '@/shared/types/api'

export interface ScoreboardMatrixSource {
  boardUuid: ComputedRef<string>
  /** False while the matrix view is not selected or may not be read. */
  enabled: ComputedRef<boolean>
}

export type MatrixLoadMode = 'initial' | 'refresh'

const isRatingHidden = (error: unknown): boolean =>
  isApiError(error) && error.code === 'RATING_HIDDEN'

const isBoardAccessDenied = (error: unknown): boolean =>
  isApiError(error) && (error.code === 'BOARD_ACCESS_DENIED' || error.code === 'FORBIDDEN')

const isBoardMissing = (error: unknown): boolean =>
  isApiError(error) && (error.code === 'BOARD_NOT_FOUND' || error.status === 404)

const isUnauthorized = (error: unknown): boolean => isApiError(error) && error.status === 401

/**
 * Authorized loading of the additive scoreboard matrix.
 *
 * The matrix is a bounded projection of the canonical scoreboard: row
 * `score`/`place` come from the server and are never recomputed here, and cells
 * only describe the returned column page. Rows and columns page independently
 * through the server echo, so nothing is silently dropped.
 *
 * A `403 RATING_HIDDEN` purges the matrix, a lost session purges it, and a
 * denial without participant eligibility leaves no columns. Route, account and
 * unmount generations discard stale responses, and an automatic re-read only
 * happens through the scoped visibility/focus/online revalidator.
 */
export function useScoreboardMatrix({ boardUuid, enabled }: ScoreboardMatrixSource) {
  const { state: session } = useSession()

  const matrix = ref<ScoreboardMatrixResponse | null>(null)
  const loading = ref(false)
  const refreshing = ref(false)
  const error = ref<unknown>(null)
  /** The organizer hides the rating: the matrix must not stay on screen. */
  const hidden = ref(false)
  /** No participant-readable columns; the canonical ranking is still valid. */
  const forbidden = ref(false)
  const signedOut = ref(false)

  const rowOffset = ref(0)
  const columnOffset = ref(0)
  const rowLimit = MATRIX_ROW_LIMIT
  const columnLimit = MATRIX_COLUMN_LIMIT

  let generation = 0
  let disposed = false
  let started = false

  function isStale(gen: number, boardAtRequest: string): boolean {
    return disposed || gen !== generation || boardUuid.value !== boardAtRequest
  }

  function clearMatrix() {
    matrix.value = null
    error.value = null
  }

  function resetPages() {
    rowOffset.value = 0
    columnOffset.value = 0
  }

  const revalidator = createStaleRevalidator({
    canRevalidate: () =>
      enabled.value && matrix.value !== null && !hidden.value && !forbidden.value && !signedOut.value,
    isBusy: () => loading.value || refreshing.value,
    onRevalidate: () => {
      void load('refresh')
    },
  })

  async function load(mode: MatrixLoadMode = 'initial') {
    if (!enabled.value) return
    const gen = ++generation
    const boardAtRequest = boardUuid.value

    if (mode === 'initial' || matrix.value === null) {
      // A new query identity must never keep another page's rows under new
      // bounds, so the initial state clears instead of showing mixed data.
      matrix.value = null
      loading.value = true
      refreshing.value = false
    } else {
      // Paging and manual updates keep the current page and its scroll/focus
      // geometry; the footer keeps echoing the applied server page.
      refreshing.value = true
    }
    error.value = null
    hidden.value = false
    forbidden.value = false
    signedOut.value = false

    try {
      const loaded = await boardsApi.getScoreboardMatrix(boardAtRequest, {
        limit: rowLimit,
        offset: rowOffset.value,
        columnLimit,
        columnOffset: columnOffset.value,
      })
      if (isStale(gen, boardAtRequest)) return
      matrix.value = loaded
      revalidator.markLoaded()
    } catch (caught) {
      if (isStale(gen, boardAtRequest)) return
      if (isRatingHidden(caught)) {
        clearMatrix()
        hidden.value = true
        return
      }
      if (isUnauthorized(caught)) {
        clearMatrix()
        signedOut.value = true
        return
      }
      if (isBoardAccessDenied(caught) || isBoardMissing(caught)) {
        clearMatrix()
        forbidden.value = true
        return
      }
      // A refresh failure keeps the last successful matrix and its canonical
      // `updatedAt`; an initial failure has nothing to keep.
      error.value = caught
    } finally {
      if (!isStale(gen, boardAtRequest)) {
        loading.value = false
        refreshing.value = false
      }
    }
  }

  function refresh() {
    return load(matrix.value === null ? 'initial' : 'refresh')
  }

  function setRowOffset(next: number) {
    const offset = Math.max(0, Math.trunc(next))
    if (offset === rowOffset.value) return
    rowOffset.value = offset
    void load('refresh')
  }

  function setColumnOffset(next: number) {
    const offset = Math.max(0, Math.trunc(next))
    if (offset === columnOffset.value) return
    columnOffset.value = offset
    void load('refresh')
  }

  function previousRowPage() {
    const applied = matrix.value?.offset ?? rowOffset.value
    setRowOffset(Math.max(0, applied - rowLimit))
  }

  function nextRowPage() {
    const applied = matrix.value
    if (!applied) return
    setRowOffset(applied.offset + applied.items.length)
  }

  function previousColumnPage() {
    const applied = matrix.value?.columnOffset ?? columnOffset.value
    setColumnOffset(Math.max(0, applied - columnLimit))
  }

  function nextColumnPage() {
    const applied = matrix.value
    if (!applied) return
    setColumnOffset(applied.columnOffset + applied.columns.length)
  }

  // Session identity, not just the status: switching accounts must never keep
  // the previous account's matrix.
  const accountKey = computed(() =>
    session.status === 'authenticated' ? `user:${session.user?.uuid ?? 'unknown'}` : session.status,
  )

  watch(
    accountKey,
    (next, previous) => {
      if (!started || next === previous) return
      generation += 1
      clearMatrix()
      resetPages()
      hidden.value = false
      forbidden.value = false
      signedOut.value = false
      loading.value = false
      refreshing.value = false
      if (!next.startsWith('user:')) {
        signedOut.value = true
        return
      }
      void load('initial')
    },
    { flush: 'sync' },
  )

  watch(
    () => [boardUuid.value, enabled.value] as const,
    ([boardAtRequest, isEnabled], previous) => {
      const boardChanged = previous === undefined || previous[0] !== boardAtRequest
      const becameEnabled = previous !== undefined && !previous[1] && isEnabled
      started = true
      if (boardChanged) {
        generation += 1
        clearMatrix()
        resetPages()
        hidden.value = false
        forbidden.value = false
        signedOut.value = false
        loading.value = false
        refreshing.value = false
      }
      if (!isEnabled) {
        loading.value = false
        refreshing.value = false
        return
      }
      if (boardChanged) void load('initial')
      else if (becameEnabled) void load(matrix.value === null ? 'initial' : 'refresh')
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    disposed = true
    generation += 1
    revalidator.dispose()
  })

  return {
    matrix,
    loading,
    refreshing,
    error,
    hidden,
    forbidden,
    signedOut,
    rowLimit,
    columnLimit,
    refresh,
    setRowOffset,
    setColumnOffset,
    previousRowPage,
    nextRowPage,
    previousColumnPage,
    nextColumnPage,
  }
}
