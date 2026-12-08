import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { uniqueBoards } from '@/features/boards/boardPresentation'
import { useSession } from '@/features/auth/session'
import type { BoardListItem } from '@/shared/types/api'

const PAGE_SIZE = 50

/**
 * Participant catalog data: the joined/public list, paging and failure states.
 *
 * The list endpoint already answers with one row per board plus a `joined` flag,
 * so this composable never merges two lists or renders a board twice. The
 * account identity is part of the request scope: switching account clears the
 * rows immediately and a late response from the previous account is dropped.
 */
export function useBoardCatalog() {
  const { state } = useSession()
  const authenticated = computed(() => state.status === 'authenticated')
  const scope = computed(() => `${state.status}:${state.user?.uuid ?? ''}`)

  const items = ref<BoardListItem[]>([])
  const total = ref(0)
  const loading = ref(true)
  const loadingMore = ref(false)
  const error = ref<unknown>(null)

  let requestId = 0

  const hasMore = computed(() => items.value.length < total.value)

  function clear() {
    items.value = []
    total.value = 0
    error.value = null
    loadingMore.value = false
  }

  async function load(resetList = true) {
    const id = ++requestId
    const scopeAtRequest = scope.value
    error.value = null
    if (resetList) {
      clear()
      loading.value = true
    } else {
      loadingMore.value = true
    }
    try {
      const page = await boardsApi.listBoards({
        limit: PAGE_SIZE,
        offset: resetList ? 0 : items.value.length,
      })
      if (id !== requestId || scope.value !== scopeAtRequest) return
      items.value = uniqueBoards(resetList ? page.items : [...items.value, ...page.items])
      total.value = page.total
    } catch (caught) {
      if (id !== requestId || scope.value !== scopeAtRequest) return
      if (resetList) {
        items.value = []
        total.value = 0
      }
      error.value = caught
    } finally {
      if (id === requestId) {
        loading.value = false
        loadingMore.value = false
      }
    }
  }

  watch(scope, () => void load(true), { immediate: true })

  onBeforeUnmount(() => {
    // A response that arrives after the page is gone must not be committed.
    requestId += 1
  })

  return {
    authenticated,
    items,
    total,
    loading,
    loadingMore,
    error,
    hasMore,
    load,
    loadMore: () => load(false),
  }
}
