import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { scheduleSummary, standingSummary } from '@/features/boards/boardPresentation'
import {
  canManageParticipants,
  canManageStaff,
  canReadAudit,
  hasBoardPermission,
  isBoardJoinOffered,
} from '@/features/boards/permissions'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import type { Board, BoardMe, BoardPermissionsResponse, ModuleListItem } from '@/shared/types/api'

const MODULE_PAGE_SIZE = 100

/**
 * Board overview data for the participant page: board, own membership, scoped
 * permissions and the paged module selector. The page keeps only presentation
 * and dialog state.
 *
 * Generations, the denial branch and the preview progress rule are the existing
 * contracts. The account identity is part of the load scope so a route or
 * account change clears the previous board and its private data before the next
 * response arrives, and a late response is dropped.
 */
export function useBoardOverview(boardUuid: ComputedRef<string>) {
  const { state } = useSession()

  const board = ref<Board | null>(null)
  const me = ref<BoardMe | null>(null)
  const permissions = ref<BoardPermissionsResponse | null>(null)
  const modules = ref<ModuleListItem[]>([])
  const modulesTotal = ref(0)
  const modulesOffset = ref(0)
  const modulesLoading = ref(false)
  const modulesError = ref<unknown>(null)
  const loading = ref(true)
  const error = ref<unknown>(null)
  const permissionsError = ref<unknown>(null)
  const accessDenied = ref(false)
  const leaving = ref(false)
  const leaveError = ref<unknown>(null)

  let loadId = 0
  const scope = computed(() => `${state.status}:${state.user?.uuid ?? ''}`)

  const isGlobalAdmin = computed(() => state.user?.roles.includes('admin') ?? false)
  const isAuthenticated = computed(() => state.status === 'authenticated')
  const canManageBoard = computed(() => {
    if (isGlobalAdmin.value) return true
    if (hasBoardPermission(permissions.value, 'board.update')) return true
    const management = ['module.create', 'module.update', 'module.delete', 'module.tasks.manage'] as const
    if (management.some((code) => hasBoardPermission(permissions.value, code))) return true
    return Boolean(
      permissions.value?.modules.some((entry) =>
        management.some((code) => entry.permissions.includes(code)),
      ),
    )
  })
  const canOpenStaff = computed(
    () =>
      canManageStaff(permissions.value) ||
      canManageParticipants(permissions.value) ||
      canReadAudit(permissions.value),
  )
  const canJoinFromPage = computed(() => isBoardJoinOffered(board.value, me.value))
  const scheduleLabel = computed(() => (board.value ? scheduleSummary(board.value) : ''))
  // Own progress is an unfiltered server aggregate; it is never summed from the
  // loaded module cards and never shown for a staff preview read.
  const boardTaskProgress = computed(() =>
    me.value?.joined && me.value.preview !== true ? (me.value.taskProgress ?? null) : null,
  )
  const standing = computed(() => {
    if (!me.value?.joined) return ''
    return standingSummary({
      joinedAt: me.value.joinedAt,
      score: me.value.score,
      place: me.value.place,
      ratingHidden: board.value?.rating.visibility !== 'PUBLIC',
    })
  })
  const hasMoreModules = computed(() => modulesOffset.value < modulesTotal.value)

  function mergeModules(existing: ModuleListItem[], incoming: ModuleListItem[]): ModuleListItem[] {
    const seen = new Set(existing.map((module) => module.uuid))
    return [...existing, ...incoming.filter((module) => !seen.has(module.uuid))]
  }

  function clearBoard() {
    board.value = null
    me.value = null
    permissions.value = null
    permissionsError.value = null
    accessDenied.value = false
    error.value = null
    modules.value = []
    modulesTotal.value = 0
    modulesOffset.value = 0
    modulesError.value = null
    modulesLoading.value = false
    leaveError.value = null
  }

  async function load() {
    const id = ++loadId
    const boardAtRequest = boardUuid.value
    const scopeAtRequest = scope.value
    const stale = () => id !== loadId || boardUuid.value !== boardAtRequest || scope.value !== scopeAtRequest

    clearBoard()
    loading.value = true
    try {
      const loadedBoard = await boardsApi.getBoard(boardAtRequest)
      if (stale()) return
      board.value = loadedBoard
      if (!isAuthenticated.value) return
      const loadedMe = await boardsApi.getBoardMe(boardAtRequest)
      if (stale()) return
      me.value = loadedMe
      try {
        const page = await boardsApi.listModules(boardAtRequest, { limit: MODULE_PAGE_SIZE })
        if (stale()) return
        modules.value = page.items
        modulesTotal.value = page.total
        modulesOffset.value = page.offset + page.items.length
      } catch (caught) {
        if (stale()) return
        // A TEAM board has no score subject before the participant joins.
        // Modules are not needed to render the join affordance; the page reloads
        // them after the real join succeeds.
        if (isApiError(caught) && caught.code === 'WRONG_PARTICIPATION_MODE') {
          modules.value = []
          modulesTotal.value = 0
          modulesOffset.value = 0
        } else {
          throw caught
        }
      }
      try {
        const loadedPermissions = await boardsApi.getMyPermissions(boardAtRequest)
        if (stale()) return
        permissions.value = loadedPermissions
      } catch (caught) {
        if (stale()) return
        permissions.value = null
        // A 403 is the server answering "this viewer is not staff": the
        // expected state for participants, not an outage. Only leave a real
        // transport/gateway failure for the degradation banner.
        if (isApiError(caught) && (caught.status === 403 || caught.code === 'FORBIDDEN' || caught.code === 'BOARD_ACCESS_DENIED')) {
          permissionsError.value = null
        } else {
          permissionsError.value = caught
        }
      }
    } catch (caught) {
      if (stale()) return
      if (
        isApiError(caught) &&
        (caught.code === 'BOARD_ACCESS_DENIED' ||
          caught.code === 'BOARD_NOT_FOUND' ||
          caught.code === 'FORBIDDEN' ||
          caught.status === 404 ||
          caught.status === 403)
      ) {
        accessDenied.value = true
      } else {
        error.value = caught
      }
    } finally {
      if (id === loadId) loading.value = false
    }
  }

  async function loadMoreModules() {
    if (modulesLoading.value || !hasMoreModules.value) return
    const id = loadId
    const boardAtRequest = boardUuid.value
    const scopeAtRequest = scope.value
    modulesLoading.value = true
    modulesError.value = null
    try {
      const page = await boardsApi.listModules(boardAtRequest, {
        limit: MODULE_PAGE_SIZE,
        offset: modulesOffset.value,
      })
      if (id !== loadId || boardUuid.value !== boardAtRequest || scope.value !== scopeAtRequest) return
      modules.value = mergeModules(modules.value, page.items)
      modulesTotal.value = page.total
      modulesOffset.value = page.offset + page.items.length
    } catch (caught) {
      if (id !== loadId || boardUuid.value !== boardAtRequest || scope.value !== scopeAtRequest) return
      modulesError.value = caught
    } finally {
      if (id === loadId) modulesLoading.value = false
    }
  }

  async function leave() {
    leaving.value = true
    leaveError.value = null
    try {
      await boardsApi.leaveBoard(boardUuid.value)
      await load()
    } catch (caught) {
      leaveError.value = caught
    } finally {
      leaving.value = false
    }
  }

  // The reloaded board/me/module state is the join confirmation: the server
  // decides whether the caller is now a participant.
  async function onJoined() {
    await load()
  }

  watch([boardUuid, scope], () => void load(), { immediate: true })

  onBeforeUnmount(() => {
    loadId += 1
  })

  return {
    board,
    me,
    permissions,
    modules,
    modulesTotal,
    modulesLoading,
    modulesError,
    loading,
    error,
    permissionsError,
    accessDenied,
    leaving,
    leaveError,
    isGlobalAdmin,
    isAuthenticated,
    canManageBoard,
    canOpenStaff,
    canJoinFromPage,
    scheduleLabel,
    boardTaskProgress,
    standing,
    hasMoreModules,
    load,
    loadMoreModules,
    leave,
    onJoined,
  }
}
