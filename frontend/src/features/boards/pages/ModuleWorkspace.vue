<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import ModulePage from './ModulePage.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import TaskDialog from '@/features/boards/components/TaskDialog.vue'
import { useSession } from '@/features/auth/session'
import { useTaskRevalidation } from '@/features/boards/taskInvalidation'
import { useDirtyNavigationGuard } from '@/features/boards/useDirtyNavigationGuard'

/**
 * The module workspace is the permanent surface: one grid, one scroll position,
 * one filter/search state. A task is a temporary route-driven overlay
 * (`?task=<uuid>`) rendered by the shared accessible dialog, never a split pane
 * and never a second copy of the reader.
 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { state } = useSession()

const grid = ref<{ refreshProgress: () => Promise<void> } | null>(null)
const dialog = ref<{ dirty?: boolean; isDirty?: () => boolean } | null>(null)
const element = ref<HTMLElement | null>(null)

const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
const scopeKey = computed(() => `${boardUuid.value}/${moduleUuid.value}`)
const modulePath = computed(() => `/boards/${boardUuid.value}/modules/${moduleUuid.value}`)
const openTaskUuid = computed(() => {
  const value = route.query.task
  return typeof value === 'string' && value.length > 0 ? value : null
})

// Captured when the overlay opens so closing restores the exact tile and scroll
// position even after a background revalidation replaced the task page.
let returnScrollY = 0
let returnTaskUuid: string | null = null

function restoreGridFocus(uuid: string) {
  const root = element.value
  if (!root) return
  const tile = Array.from(root.querySelectorAll<HTMLElement>('[data-task-uuid]'))
    .find((item) => item.dataset.taskUuid === uuid)
  if (tile) {
    tile.focus({ preventScroll: true })
    return
  }
  // The tile is gone (filtered out, deleted or revoked): fall back to the
  // module heading instead of leaving focus on a removed node.
  root.querySelector<HTMLElement>('[data-module-heading]')?.focus({ preventScroll: true })
}

watch(openTaskUuid, async (uuid, previous) => {
  if (uuid && !previous) {
    returnScrollY = window.scrollY
    returnTaskUuid = uuid
    return
  }
  if (!uuid && previous) {
    await nextTick()
    if (Math.abs(window.scrollY - returnScrollY) > 1) window.scrollTo({ top: returnScrollY })
    if (returnTaskUuid) restoreGridFocus(returnTaskUuid)
    returnTaskUuid = null
  }
}, { flush: 'post' })

/**
 * Only a Back entry that resolves to *this* module without its own task query
 * is a safe close target. A shared/direct overlay URL, a different module, a
 * different board or another task entry all fall back to replacing the current
 * entry with this module's URL, so closing can never leave the participant on
 * someone else's board.
 */
function backTargetsThisModule(): boolean {
  if (typeof window === 'undefined') return false
  const state = window.history.state as { back?: unknown } | null
  const back = typeof state?.back === 'string' ? state.back : null
  if (!back) return false
  const [withoutHash] = back.split('#')
  const [path, search = ''] = (withoutHash ?? '').split('?')
  if (path !== modulePath.value) return false
  return !new URLSearchParams(search).has('task')
}

/** Module URL with the overlay query removed and unrelated safe params kept. */
function moduleTarget(): { path: string; query: Record<string, string | string[]> } {
  const query = { ...route.query }
  delete query.task
  return { path: modulePath.value, query: query as Record<string, string | string[]> }
}

function closeTask() {
  // Back closes the overlay and restores the module entry without stacking a
  // redundant one, but only when Back actually resolves to this module.
  if (backTargetsThisModule()) {
    router.back()
    return
  }
  void router.replace(moduleTarget())
}

function onSubmitted() {
  // Canonical server result already arrived in the reader; refresh only the
  // affected module/progress and keep the grid, filter and scroll intact.
  void grid.value?.refreshProgress()
}

const {
  confirmOpen: discardOpen,
  allow: allowNavigation,
  consumeBypass,
  stay: keepEditing,
  discard: discardAnswer,
} = useDirtyNavigationGuard({
  isDirty: () => openTaskUuid.value !== null
    && (dialog.value?.dirty === true || dialog.value?.isDirty?.() === true),
})

// Closing the overlay (Back, Escape, close button, another task) and leaving
// the module both abort on a dirty manual draft; Vue Router restores the
// history position itself, so the draft and the URL stay intact. Confirming
// Discard replays the recorded traversal, so Back/Forward keep working.
onBeforeRouteUpdate((to) => {
  if (consumeBypass(to.fullPath)) return true
  if (!openTaskUuid.value) return true
  // A close is normally a Back entry (traversal) and is replayed as such. The
  // fallback only applies to a direct-URL close, which replaces in place.
  return allowNavigation({ fullPath: to.fullPath, fallback: !to.query.task ? 'replace' : 'push' })
})

onBeforeRouteLeave((to) => {
  if (consumeBypass(to.fullPath)) return true
  if (!openTaskUuid.value) return true
  return allowNavigation({ fullPath: to.fullPath, fallback: 'push' })
})

// Another tab (or a return from the standalone page) revalidates this grid.
useTaskRevalidation({
  accountId: () => state.user?.uuid ?? null,
  currentScope: () => ({ boardUuid: boardUuid.value, moduleUuid: moduleUuid.value }),
  revalidate: () => {
    void grid.value?.refreshProgress()
  },
})
</script>

<template>
  <div ref="element" class="module-workspace">
    <div class="module-workspace__grid" :key="scopeKey">
      <ModulePage ref="grid" />
    </div>

    <TaskDialog
      v-if="openTaskUuid"
      :key="`${scopeKey}/${openTaskUuid}`"
      ref="dialog"
      :board-uuid="boardUuid"
      :module-uuid="moduleUuid"
      :task-uuid="openTaskUuid"
      @close="closeTask"
      @submitted="onSubmitted"
    />

    <ConfirmDialog
      v-if="openTaskUuid"
      :open="discardOpen"
      :title="t('boards.workspace.discardTitle')"
      :description="t('boards.workspace.discardBody')"
      :confirm-label="t('boards.workspace.discardConfirm')"
      destructive
      @update:open="(open) => { if (!open) keepEditing() }"
      @confirm="discardAnswer"
    />
  </div>
</template>

<style scoped>
.module-workspace,
.module-workspace__grid {
  min-width: 0;
}
</style>
