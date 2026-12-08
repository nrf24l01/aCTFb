import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { moduleWorkspacePath } from '@/features/boards/boardPresentation'
import { clearRecentModule, readLatestRecentModule } from '@/features/boards/recentModules'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import type { Board, Module, ModuleStatus } from '@/shared/types/api'

export interface ContinueModuleTarget {
  boardUuid: string
  moduleUuid: string
  boardName: string
  moduleName: string
  /** Canonical module workspace URL; it never carries a task query. */
  path: string
}

export interface ContinueModuleOptions {
  /** Restrict the hint to one board (board page) instead of the global recent list. */
  boardUuid?: ComputedRef<string | null | undefined>
}

const DENIED_STATUSES = [401, 403, 404] as const
/** A module the organizer disabled or finished is closed, not merely upcoming. */
const CLOSED_MODULE_STATUSES: readonly ModuleStatus[] = ['DISABLED', 'FINISHED']

type HintState = 'valid' | 'closed' | 'unavailable'

function hintState(board: Board, module: Module): HintState {
  // A hint whose module belongs to another board is corrupt or foreign.
  if (module.boardUuid !== board.uuid) return 'closed'
  // Participant visibility: joined membership, no staff preview, live eligibility.
  if (board.joined !== true || board.preview === true || board.canParticipate === false) {
    return 'closed'
  }
  if (module.preview === true || module.canParticipate === false) return 'closed'
  if (CLOSED_MODULE_STATUSES.includes(module.status)) return 'closed'
  if (module.status !== 'ACTIVE') return 'unavailable'
  return 'valid'
}

/**
 * Server-revalidated resume entry for the stored board/module hint.
 *
 * The stored identifiers are a hint, never an access grant: the board and module
 * are read again and the participant rules (joined, not a staff preview, active
 * module) must hold before any metadata or link is shown. A definite denial or a
 * closed/revoked target removes the hint; a transport failure hides the target
 * but keeps the hint for a later retry. Responses that arrive after an account
 * or board change, or after unmount, are dropped.
 */
export function useContinueModule(options: ContinueModuleOptions = {}) {
  const { state } = useSession()
  const target = ref<ContinueModuleTarget | null>(null)

  const accountUuid = computed(() =>
    state.status === 'authenticated' ? (state.user?.uuid ?? null) : null,
  )
  const scope = computed(() => `${accountUuid.value ?? ''}:${options.boardUuid?.value ?? ''}`)

  let requestId = 0

  function isDenied(caught: unknown): boolean {
    return (
      isApiError(caught) && (DENIED_STATUSES as readonly number[]).includes(caught.status)
    )
  }

  async function revalidate(): Promise<void> {
    const id = ++requestId
    const scopeAtRequest = scope.value
    const account = accountUuid.value
    target.value = null
    if (!account) return

    const hint = readLatestRecentModule(account, options.boardUuid?.value ?? null)
    if (!hint) return

    try {
      const [board, loadedModule] = await Promise.all([
        boardsApi.getBoard(hint.boardUuid),
        boardsApi.getModule(hint.boardUuid, hint.moduleUuid),
      ])
      if (id !== requestId || scope.value !== scopeAtRequest) return

      const outcome = hintState(board, loadedModule)
      if (outcome !== 'valid') {
        // Definite revocation/closure drops the hint; an upcoming module keeps it
        // for a later visit because it may still open.
        if (outcome === 'closed') clearRecentModule(account, hint.boardUuid)
        return
      }
      target.value = {
        boardUuid: board.uuid,
        moduleUuid: loadedModule.uuid,
        boardName: board.name,
        moduleName: loadedModule.name,
        path: moduleWorkspacePath(loadedModule),
      }
    } catch (caught) {
      if (id !== requestId || scope.value !== scopeAtRequest) return
      // A definite denial is authoritative and removes the stale hint. A
      // transport/5xx failure proves nothing, so no metadata is shown but the
      // hint is kept for a later retry.
      if (isDenied(caught)) clearRecentModule(account, hint.boardUuid)
    }
  }

  watch(scope, () => void revalidate(), { immediate: true })

  onBeforeUnmount(() => {
    // A response that resolves after the surface is gone must not commit.
    requestId += 1
  })

  return { target, revalidate }
}
