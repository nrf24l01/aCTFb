<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import BoardEditorFields from '@/features/admin/components/board-editor/BoardEditorFields.vue'
import { useBoardEditorForm } from '@/features/admin/components/board-editor/useBoardEditorForm'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'
import { useSession } from '@/features/auth/session'
import { boardsApi } from '@/features/boards/api/boards'
import { hasBoardPermission } from '@/features/boards/permissions'
import type { AdminBoard, BoardPermissionsResponse } from '@/shared/types/api'

/**
 * Dedicated board settings page.
 *
 * Editing `/admin/boards/:boardUuid/settings` loads the real board and the live
 * scoped permissions; creating `/admin/boards/new` stays a global-admin action,
 * exactly like the board list's Create board dialog. The form, its validation
 * and the request payload come from the shared board editor composable, so the
 * admin surfaces cannot diverge in their wire contract.
 *
 * Nothing is auto-saved: only an explicit submit writes, and a failure keeps
 * the whole draft on screen.
 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { state } = useSession()

const boardUuid = computed(() =>
  typeof route.params.boardUuid === 'string' && route.params.boardUuid ? route.params.boardUuid : null,
)
const isEdit = computed(() => Boolean(boardUuid.value))
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const board = ref<AdminBoard | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const loading = ref(true)
const error = ref<unknown>(null)
const saved = ref(false)

const editor = useBoardEditorForm({
  board: () => board.value,
  canManageAccessGroups: () =>
    isEdit.value ? hasBoardPermission(permissions.value, 'platform.access_groups.manage') : isAdmin.value,
})

const guard = useEditorPageGuard(() => editor.isDirty(), { identityParams: ['boardUuid'] })

const canEditBoard = computed(() => hasBoardPermission(permissions.value, 'board.update'))
const backToBoard = computed(() =>
  boardUuid.value ? `/admin/boards/${boardUuid.value}?section=settings` : '/admin/boards',
)

let loadToken = 0

async function load() {
  const token = ++loadToken
  loading.value = true
  error.value = null
  saved.value = false
  board.value = null
  permissions.value = null
  try {
    const uuid = boardUuid.value
    if (!uuid) {
      // Creating a board is a global-admin action. No board metadata exists yet,
      // so nothing is fetched and no write capability is inferred.
      editor.reset()
      return
    }
    const [loadedBoard, loadedPermissions] = await Promise.all([
      boardsApi.getAdminBoard(uuid),
      boardsApi.getMyPermissions(uuid),
    ])
    if (token !== loadToken) return
    board.value = loadedBoard
    permissions.value = loadedPermissions
    editor.reset()
  } catch (caught) {
    if (token !== loadToken) return
    error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

watch(boardUuid, () => {
  void load()
})

// A load that resolves after the page is gone must not reset a disposed form.
onUnmounted(() => {
  loadToken += 1
})

async function save() {
  saved.value = false
  const result = await editor.submit()
  if (!result) return
  saved.value = true
  if (!isEdit.value) {
    // Creating a board is not publishing it. Continue on the real settings route
    // so the same shared form manages the new board.
    await guard.navigate(() => router.replace(`/admin/boards/${result.uuid}/settings`))
  }
}

/** The access change was acknowledged: write it and report the result. */
async function confirmGateChange() {
  const result = await editor.confirmPendingSave()
  if (result) saved.value = true
}

onMounted(() => {
  void load()
})
</script>

<template>
  <PageContainer>
    <div class="mb-4 text-sm">
      <RouterLink
        :to="backToBoard"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ isEdit ? (board?.name ?? t('navigation.boardStudio')) : t('admin.boardsAdmin.heading') }}
      </RouterLink>
    </div>

    <LoadingState v-if="loading" :rows="6" />
    <ErrorAlert v-else-if="error" :error="error" :title="t('studio.pages.boardEditor.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
    </ErrorAlert>
    <EmptyState
      v-else-if="!isEdit && !isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('studio.pages.boardEditor.adminOnlyBody')"
    />
    <EmptyState
      v-else-if="isEdit && !canEditBoard"
      :title="t('studio.pages.boardEditor.noAccessTitle')"
      :description="t('studio.pages.boardEditor.noAccessBody')"
    >
      <Button as-child variant="outline">
        <RouterLink :to="backToBoard">{{ t('studio.pages.boardEditor.backToStudio') }}</RouterLink>
      </Button>
    </EmptyState>

    <template v-else>
      <PageHeader
        :title="isEdit ? t('studio.pages.boardEditor.editTitle') : t('studio.pages.boardEditor.createTitle')"
        :description="isEdit ? `${board?.name ?? t('studio.pages.boardEditor.boardFallback')} · ${board?.slug ?? ''}` : t('studio.pages.boardEditor.createBody')"
      >
        <template #actions>
          <Button as-child variant="outline">
            <RouterLink :to="backToBoard">{{ isEdit ? t('studio.pages.boardEditor.backToSettings') : t('studio.pages.boardEditor.backToBoards') }}</RouterLink>
          </Button>
        </template>
      </PageHeader>

      <Alert v-if="saved" class="mb-4 rounded-none border-status-success-border bg-status-success-surface">
        <AlertTitle>{{ t('studio.pages.savedTitle') }}</AlertTitle>
        <AlertDescription>{{ t('studio.pages.boardEditor.savedBody') }}</AlertDescription>
      </Alert>
      <ErrorAlert v-if="editor.error.value" :error="editor.error.value" :title="t('studio.pages.boardEditor.saveFailed')" class="mb-4" />

      <form class="authoring-body" novalidate @submit.prevent="save">
        <BoardEditorFields :editor="editor" />

        <div class="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button as-child variant="ghost">
            <RouterLink :to="backToBoard">{{ t('common.cancel') }}</RouterLink>
          </Button>
          <Button type="submit" :disabled="editor.pending.value">
            {{ editor.pending.value ? t('common.saving') : isEdit ? t('studio.saveChanges') : t('studio.pages.boardEditor.createTitle') }}
          </Button>
        </div>
      </form>
    </template>

    <ConfirmDialog
      :open="editor.gateChangeConfirmOpen.value"
      :title="t('studio.pages.boardEditor.gateTitle')"
      :description="t('studio.pages.boardEditor.gateBody')"
      :confirm-label="t('studio.pages.boardEditor.gateConfirm')"
      destructive
      :pending="editor.pending.value"
      @update:open="(value) => { if (!value) editor.gateChangeConfirmOpen.value = false }"
      @confirm="confirmGateChange"
    />
    <ConfirmDialog
      :open="guard.discardOpen.value"
      :title="t('studio.pages.boardEditor.discardTitle')"
      :description="t('studio.pages.discardBody')"
      :confirm-label="t('studio.pages.discardConfirm')"
      destructive
      @update:open="(value) => { if (!value) guard.keepEditing() }"
      @confirm="guard.discardAndLeave()"
    />
  </PageContainer>
</template>
