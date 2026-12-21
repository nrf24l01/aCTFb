import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { translate } from '@/shared/i18n'
import { groupTasksByCategory, searchTasks } from '@/features/boards/taskGroups'
import { boardsApi } from '@/features/boards/api/boards'
import { recordParticipantModuleVisit } from '@/features/boards/recentModules'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import type { Board, Module, TaskCompletion, TaskListItem } from '@/shared/types/api'

export type CompletionSelection = 'ALL' | TaskCompletion

const TASK_PAGE_SIZE = 100
const ACCESS_OR_MISSING_STATUSES = [401, 403, 404] as const

export interface ModuleTasksSource {
  boardUuid: ComputedRef<string>
  moduleUuid: ComputedRef<string>
}

/**
 * Authorized module/task loading for the participant module page.
 *
 * The route-derived identifiers are passed in so this composable owns only the
 * server data, completion filter, paging and background refresh; the page keeps
 * the route and presentation. Generations, cancellation, preview/denial states
 * and the atomic post-submit refresh are the existing contracts, unchanged.
 */
export function useModuleTasks({ boardUuid, moduleUuid }: ModuleTasksSource) {
  const { state: session } = useSession()
  const board = ref<Board | null>(null)
  const module = ref<Module | null>(null)
  const tasks = ref<TaskListItem[]>([])
  const tasksTotal = ref(0)
  const tasksOffset = ref(0)
  const tasksLoading = ref(false)
  const tasksError = ref<unknown>(null)
  const completion = ref<CompletionSelection>('ALL')
  const searchQuery = ref('')
  const loading = ref(true)
  const error = ref<unknown>(null)
  const tasksUnavailable = ref(false)

  let loadId = 0
  let taskRequestId = 0
  let refreshId = 0
  let taskController: AbortController | null = null

  // The backend marks a staff management preview explicitly; it is not inferred
  // from board.joined, because a participant row can outlive a revoked group.
  const isPreview = computed(() => module.value?.preview === true)
  const isTaskModule = computed(
    () => module.value?.type === 'TASKS' || module.value?.type === 'EXTENSION',
  )
  // Progress is an unfiltered server aggregate; it never follows the filtered
  // task page total and is hidden in preview/older-server responses.
  const moduleProgress = computed(() =>
    module.value?.taskProgress && !isPreview.value ? module.value.taskProgress : null,
  )
  const showTaskControls = computed(
    () =>
      isTaskModule.value &&
      !isPreview.value &&
      board.value?.joined === true &&
      module.value?.canParticipate !== false &&
      Boolean(module.value?.taskProgress) &&
      !tasksUnavailable.value,
  )
  const hasMoreTasks = computed(() => tasksOffset.value < tasksTotal.value)
  const searchActive = computed(() => searchQuery.value.trim() !== '')
  // Search is local to the authorized, already-loaded page: the task list
  // endpoint has no query parameter, so nothing claims a global result set.
  const visibleTasks = computed(() => searchTasks(tasks.value, searchQuery.value))
  const taskGroups = computed(() => groupTasksByCategory(visibleTasks.value))

  const filterOptions = computed<Array<{ value: CompletionSelection; label: string }>>(() => [
    { value: 'ALL', label: translate('boards.modulePage.filterAll') },
    { value: 'UNSOLVED', label: translate('boards.modulePage.filterUnsolved') },
    { value: 'SOLVED', label: translate('boards.modulePage.filterSolved') },
  ])

  function mergeTasks(existing: TaskListItem[], incoming: TaskListItem[]): TaskListItem[] {
    const seen = new Set(existing.map((task) => task.uuid))
    return [...existing, ...incoming.filter((task) => !seen.has(task.uuid))]
  }

  /**
   * A real denial or a vanished module/task page must clear private content
   * instead of keeping the last tiles visible. Transport/5xx failures are not
   * authorization answers and keep the last confirmed content for retry.
   */
  function isAccessOrMissing(caught: unknown): boolean {
    return (
      isApiError(caught) &&
      (ACCESS_OR_MISSING_STATUSES as readonly number[]).includes(caught.status)
    )
  }

  function isStale(id: number, boardAtRequest: string, moduleAtRequest: string): boolean {
    return (
      id !== loadId ||
      boardUuid.value !== boardAtRequest ||
      moduleUuid.value !== moduleAtRequest
    )
  }

  function taskPageQuery(filter: CompletionSelection, offset: number) {
    return filter === 'ALL'
      ? { limit: TASK_PAGE_SIZE, offset }
      : { limit: TASK_PAGE_SIZE, offset, completion: filter }
  }

  async function loadTasks(reset: boolean, propagate: boolean) {
    if (!isTaskModule.value) return
    // Any explicit load (filter change, Load more, route load) supersedes an
    // in-flight background refresh.
    refreshId += 1
    const requestId = ++taskRequestId
    taskController?.abort()
    const controller = new AbortController()
    taskController = controller

    if (reset) {
      tasks.value = []
      tasksTotal.value = 0
      tasksOffset.value = 0
    }
    tasksError.value = null
    tasksLoading.value = true
    const offset = reset ? 0 : tasksOffset.value
    const query = taskPageQuery(completion.value, offset)

    try {
      const page = await boardsApi.listTasks(
        boardUuid.value,
        moduleUuid.value,
        query,
        controller.signal,
      )
      if (requestId !== taskRequestId) return
      tasks.value = reset ? page.items : mergeTasks(tasks.value, page.items)
      tasksTotal.value = page.total
      tasksOffset.value = page.offset + page.items.length
      tasksError.value = null
    } catch (caught) {
      if (requestId !== taskRequestId) return
      // A denied page is authoritative: drop every loaded tile so a revoked
      // reader never keeps stale private content. A staff preview or unjoined
      // reader gets the participation state; anyone else sees the real denial.
      if (isAccessOrMissing(caught)) {
        tasks.value = []
        tasksTotal.value = 0
        tasksOffset.value = 0
        tasksError.value = null
        if (module.value?.preview === true || board.value?.joined === false) {
          tasksUnavailable.value = true
          return
        }
        if (propagate) throw caught
        tasksError.value = caught
        return
      }
      if (propagate) throw caught
      tasksError.value = caught
    } finally {
      if (requestId === taskRequestId) tasksLoading.value = false
    }
  }

  async function load() {
    const id = ++loadId
    // A resume hint is attributed to the account that started this read; an
    // identity switch while the request is in flight must never write another
    // account's hint store.
    const requestedAccountUuid = session.user?.uuid
    taskRequestId += 1
    taskController?.abort()
    taskController = null

    loading.value = true
    error.value = null
    tasksUnavailable.value = false
    tasksError.value = null
    tasksLoading.value = false
    completion.value = 'ALL'
    searchQuery.value = ''
    tasks.value = []
    tasksTotal.value = 0
    tasksOffset.value = 0
    board.value = null
    module.value = null

    try {
      const [loadedBoard, loadedModule] = await Promise.all([
        boardsApi.getBoard(boardUuid.value),
        boardsApi.getModule(boardUuid.value, moduleUuid.value),
      ])
      if (id !== loadId) return
      board.value = loadedBoard
      module.value = loadedModule
      // Only a successful real participant read becomes the resume hint; staff
      // previews, denied reads and closed modules never reach this point. The
      // hint is dropped when the session now belongs to a different account,
      // so a mid-flight identity switch cannot write or resurrect a store.
      if (session.user?.uuid === requestedAccountUuid) {
        recordParticipantModuleVisit({
          status: session.status,
          accountUuid: requestedAccountUuid,
          board: loadedBoard,
          module: loadedModule,
        })
      }
      if (!isTaskModule.value) return
      await loadTasks(true, true)
    } catch (caught) {
      if (id !== loadId) return
      error.value = caught
    } finally {
      if (id === loadId) loading.value = false
    }
  }

  /**
   * Background refresh used by the persistent workspace after a submission:
   * refetches this module and the previously loaded task extent without
   * resetting the participant's completion filter or local search. Route changes
   * and unmounts win over a stale response.
   */
  async function refreshProgress() {
    // A newer refresh supersedes an older pending one.
    refreshId += 1
    const id = loadId
    const boardAtRequest = boardUuid.value
    const moduleAtRequest = moduleUuid.value
    // Keep the selected tile (and anything already paged in) rather than
    // shrinking back to the first 100 rows after a submission.
    const loadedExtent = tasks.value.length

    let loadedModule: Module
    try {
      loadedModule = await boardsApi.getModule(boardAtRequest, moduleAtRequest)
    } catch (caught) {
      if (isStale(id, boardAtRequest, moduleAtRequest)) return
      if (isAccessOrMissing(caught)) {
        // The module read is the authorization check: drop the header, progress
        // and every task tile instead of retaining private content.
        module.value = null
        tasks.value = []
        tasksTotal.value = 0
        tasksOffset.value = 0
        tasksError.value = null
        tasksUnavailable.value = false
        error.value = caught
      }
      return
    }
    if (isStale(id, boardAtRequest, moduleAtRequest)) return

    module.value = loadedModule
    error.value = null
    if (!isTaskModule.value || tasksUnavailable.value) return
    await refreshTaskPages(id, boardAtRequest, moduleAtRequest, loadedExtent)
  }

  /**
   * Atomic, bounded page refetch. The confirmed tiles stay mounted until every
   * page of the previously loaded extent is fetched, so the workspace grid's
   * height (and therefore its scroll position) never collapses mid-refresh.
   * Filter changes, route changes, explicit task loads and unmounts all cancel
   * the pending commit.
   */
  async function refreshTaskPages(
    id: number,
    boardAtRequest: string,
    moduleAtRequest: string,
    extent: number,
  ) {
    const requestId = ++refreshId
    const filterAtRequest = completion.value
    const controller = new AbortController()
    taskController?.abort()
    taskController = controller

    const pages = Math.max(1, Math.ceil(extent / TASK_PAGE_SIZE))
    let collected: TaskListItem[] = []
    let collectedTotal = 0
    let collectedOffset = 0

    const canceled = () =>
      requestId !== refreshId ||
      isStale(id, boardAtRequest, moduleAtRequest) ||
      completion.value !== filterAtRequest

    for (let pageIndex = 0; pageIndex < pages; pageIndex += 1) {
      if (canceled()) return
      const offset = pageIndex * TASK_PAGE_SIZE
      try {
        const page = await boardsApi.listTasks(
          boardAtRequest,
          moduleAtRequest,
          taskPageQuery(filterAtRequest, offset),
          controller.signal,
        )
        if (canceled()) return
        collected = mergeTasks(collected, page.items)
        collectedTotal = page.total
        collectedOffset = page.offset + page.items.length
        if (page.items.length === 0 || collectedOffset >= page.total) break
      } catch (caught) {
        if (canceled()) return
        if (isAccessOrMissing(caught)) {
          // Authorization answers clear private tiles immediately.
          tasks.value = []
          tasksTotal.value = 0
          tasksOffset.value = 0
          tasksError.value = null
          if (module.value?.preview === true || board.value?.joined === false) {
            tasksUnavailable.value = true
          } else {
            tasksError.value = caught
          }
        } else {
          // Transport/5xx keeps the confirmed list and reports the real error.
          tasksError.value = caught
        }
        return
      }
    }

    if (canceled()) return
    tasks.value = collected
    tasksTotal.value = collectedTotal
    tasksOffset.value = collectedOffset
    tasksError.value = null
  }

  function selectCompletion(next: CompletionSelection) {
    if (completion.value === next) return
    completion.value = next
    void loadTasks(true, false)
  }

  function clearFilters() {
    searchQuery.value = ''
    if (completion.value === 'ALL') return
    completion.value = 'ALL'
    void loadTasks(true, false)
  }

  function retryTasks() {
    void loadTasks(tasks.value.length === 0, false)
  }

  function loadMoreTasks() {
    if (tasksLoading.value || !hasMoreTasks.value) return
    void loadTasks(false, false)
  }

  // Route alone is not the query identity. Invalidate synchronously before a
  // prior principal's response can commit (including pagination/refresh work).
  const accountKey = computed(() =>
    session.status === 'authenticated' ? `user:${session.user?.uuid ?? 'unknown'}` : session.status,
  )
  watch([boardUuid, moduleUuid, accountKey], (_next, previous) => {
    loadId += 1
    taskRequestId += 1
    refreshId += 1
    taskController?.abort()
    taskController = null
    board.value = null
    module.value = null
    tasks.value = []
    tasksTotal.value = 0
    tasksOffset.value = 0
    tasksLoading.value = false
    tasksUnavailable.value = false
    error.value = null
    tasksError.value = null
    searchQuery.value = ''
    completion.value = 'ALL'
    loading.value = false
    // Public initial/direct reads remain supported. Logout alone clears private
    // state without immediately repopulating it through an anonymous fetch.
    if (!previous?.length || previous[2] === accountKey.value || session.status === 'authenticated') void load()
  }, { immediate: true, flush: 'sync' })

  onBeforeUnmount(() => {
    // Drop every in-flight response after the persistent workspace unmounts.
    loadId += 1
    taskRequestId += 1
    refreshId += 1
    taskController?.abort()
    taskController = null
  })

  return {
    board,
    module,
    tasks,
    tasksTotal,
    tasksLoading,
    tasksError,
    completion,
    searchQuery,
    loading,
    error,
    tasksUnavailable,
    isPreview,
    isTaskModule,
    moduleProgress,
    showTaskControls,
    hasMoreTasks,
    searchActive,
    visibleTasks,
    taskGroups,
    filterOptions,
    load,
    refreshProgress,
    selectCompletion,
    clearFilters,
    retryTasks,
    loadMoreTasks,
  }
}
