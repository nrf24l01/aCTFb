import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import {
  STUDIO_TASK_MAX_PAGES,
  STUDIO_TASK_PAGE_SIZE,
  STUDIO_TASK_WALK_LIMIT,
  filterStudioTasks,
  studioTaskCategories,
  studioTaskFilters,
  studioTaskFiltersActive,
  studioTaskPage,
  studioTaskResultLabel,
  type StudioTaskFilters,
  type StudioTaskPublicationFilter,
} from '@/features/admin/studio/task-list'
import type { AdminTask } from '@/shared/types/api'

export interface StudioTaskScope {
  boardUuid: string
  moduleUuid: string
}

export interface UseStudioTaskListOptions extends StudioTaskScope {
  pageSize?: number
  /** Debounce for the server title search; tests pass 0. */
  searchDebounceMs?: number
  /** Walk cap so a pathological module cannot loop forever. */
  maxPages?: number
  /** Native AD/Pentest modules have no task table and must not read tasks. */
  enabled?: boolean
}

/**
 * State for one module's task list in the Studio content section.
 *
 * The admin task endpoint exposes a title search plus `limit`/`offset` only, so
 * the composable reads every real page of the selected module once and then
 * composes the organizer's category/publication filters and paging over that
 * authoritative, server-ordered set. Every read is generation-guarded: a late
 * response from a previous search or module scope can never overwrite the
 * current list, and a scope change clears the previous module's rows at once.
 */
export function useStudioTaskList(options: UseStudioTaskListOptions) {
  const pageSize = options.pageSize ?? STUDIO_TASK_PAGE_SIZE
  const maxPages = options.maxPages ?? STUDIO_TASK_MAX_PAGES
  const searchDebounceMs = options.searchDebounceMs ?? 300
  const enabled = options.enabled ?? true

  let scope: StudioTaskScope = { boardUuid: options.boardUuid, moduleUuid: options.moduleUuid }
  let generation = 0
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  /** Set while the list itself rewrites the search input, so it reads once. */
  let skipSearchReload = false

  const tasks = ref<AdminTask[]>([])
  const loading = ref(true)
  const refreshing = ref(false)
  const error = ref<unknown>(null)
  const truncated = ref(false)
  const searchInput = ref('')
  const filters = ref<StudioTaskFilters>(studioTaskFilters())
  const page = ref(1)

  const categories = computed(() => {
    const found = studioTaskCategories(tasks.value)
    const selected = filters.value.category
    // A selected category stays selectable even when the current result set has
    // no row in it, so the filter never disappears from under the organizer.
    return selected !== '' && !found.includes(selected) ? [selected, ...found] : found
  })
  const filtered = computed(() => filterStudioTasks(tasks.value, filters.value))
  const pageData = computed(() => studioTaskPage(filtered.value, page.value, pageSize))
  const currentPage = computed(() => pageData.value.page)
  const pageCount = computed(() => pageData.value.pageCount)
  const hasFilters = computed(() => studioTaskFiltersActive(filters.value))
  const resultLabel = computed(() => studioTaskResultLabel(filtered.value.length, tasks.value.length))

  function cancelSearchTimer() {
    if (searchTimer !== null) {
      clearTimeout(searchTimer)
      searchTimer = null
    }
  }

  async function load(): Promise<void> {
    const token = ++generation
    if (!enabled) {
      tasks.value = []
      loading.value = false
      refreshing.value = false
      error.value = null
      truncated.value = false
      return
    }
    if (tasks.value.length === 0) loading.value = true
    else refreshing.value = true
    error.value = null
    try {
      const collected: AdminTask[] = []
      let offset = 0
      let total = 0
      for (let index = 0; index < maxPages; index += 1) {
        const response = await boardsApi.listAdminTasks(scope.boardUuid, scope.moduleUuid, {
          limit: STUDIO_TASK_WALK_LIMIT,
          offset,
          query: filters.value.query.trim() || undefined,
        })
        if (token !== generation) return
        collected.push(...response.items)
        total = response.total
        offset += response.items.length
        if (response.items.length === 0 || offset >= total) break
      }
      tasks.value = collected
      truncated.value = collected.length < total
    } catch (caught) {
      if (token !== generation) return
      error.value = caught
    } finally {
      if (token === generation) {
        loading.value = false
        refreshing.value = false
      }
    }
  }

  function reload(): Promise<void> {
    return load()
  }

  function applySearch(value: string) {
    if (filters.value.query === value) return false
    filters.value = { ...filters.value, query: value }
    page.value = 1
    return true
  }

  // The composed filter follows the input immediately so the table never lags
  // behind the typed term; only the authoritative server read is debounced.
  watch(searchInput, (value) => {
    applySearch(value)
    if (skipSearchReload) return
    cancelSearchTimer()
    if (searchDebounceMs <= 0) {
      void load()
      return
    }
    searchTimer = setTimeout(() => {
      searchTimer = null
      void load()
    }, searchDebounceMs)
  })

  function setCategory(value: string) {
    if (filters.value.category === value) return
    filters.value = { ...filters.value, category: value }
    page.value = 1
  }

  function setPublication(value: StudioTaskPublicationFilter) {
    if (filters.value.publication === value) return
    filters.value = { ...filters.value, publication: value }
    page.value = 1
  }

  function setPage(value: number) {
    page.value = studioTaskPage(filtered.value, value, pageSize).page
  }

  async function clearFilters(): Promise<void> {
    const hadQuery = filters.value.query !== ''
    cancelSearchTimer()
    filters.value = studioTaskFilters()
    page.value = 1
    if (searchInput.value !== '') {
      skipSearchReload = true
      searchInput.value = ''
      await nextTick()
      skipSearchReload = false
    }
    if (hadQuery) await load()
  }

  /** Replaces one row from an authoritative mutation response. */
  function applyTask(updated: AdminTask) {
    tasks.value = tasks.value.map((entry) => (entry.uuid === updated.uuid ? updated : entry))
  }

  /** Drops a deleted row without refetching the whole module. */
  function removeTask(taskUuid: string) {
    tasks.value = tasks.value.filter((entry) => entry.uuid !== taskUuid)
  }

  /**
   * Points the list at another board/module. Old rows and old in-flight reads
   * are discarded immediately; nothing from the previous scope can resurface.
   */
  function setScope(next: StudioTaskScope) {
    if (next.boardUuid === scope.boardUuid && next.moduleUuid === scope.moduleUuid) return
    scope = { boardUuid: next.boardUuid, moduleUuid: next.moduleUuid }
    generation += 1
    cancelSearchTimer()
    tasks.value = []
    error.value = null
    truncated.value = false
    filters.value = studioTaskFilters()
    page.value = 1
    loading.value = true
    refreshing.value = false
    if (searchInput.value !== '') {
      skipSearchReload = true
      searchInput.value = ''
      void nextTick(() => {
        skipSearchReload = false
      })
    }
    void load()
  }

  onScopeDispose(cancelSearchTimer)

  // The list owns its initial read: the selected module is the query identity.
  void load()

  return {
    tasks,
    loading,
    refreshing,
    error,
    truncated,
    searchInput,
    filters,
    categories,
    filtered,
    pageItems: computed(() => pageData.value.items),
    currentPage,
    pageCount,
    firstRow: computed(() => pageData.value.first),
    lastRow: computed(() => pageData.value.last),
    filteredTotal: computed(() => filtered.value.length),
    total: computed(() => tasks.value.length),
    hasFilters,
    resultLabel,
    reload,
    setCategory,
    setPublication,
    setPage,
    clearFilters,
    applyTask,
    removeTask,
    setScope,
  }
}

export type StudioTaskList = ReturnType<typeof useStudioTaskList>
