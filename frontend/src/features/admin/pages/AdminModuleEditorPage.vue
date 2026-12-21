<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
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
import ModuleEditorFields from '@/features/admin/components/module-editor/ModuleEditorFields.vue'
import { useModuleEditorForm } from '@/features/admin/components/module-editor/useModuleEditorForm'
import { loadAllAdminModules } from '@/features/admin/studio/loadAllAdminModules'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'
import { audiencesApi } from '@/features/audiences/api'
import { boardsApi } from '@/features/boards/api/boards'
import { canCreateModule, canManageModule } from '@/features/boards/permissions'
import type { AdminBoard, AdminModule, Audience, BoardPermissionsResponse } from '@/shared/types/api'

/**
 * Dedicated module settings page.
 *
 * Creating `/admin/boards/:boardUuid/modules/new` needs the board-level
 * `module.create` grant; editing `/admin/boards/:boardUuid/modules/:moduleUuid/edit`
 * needs the scoped `module.update` grant for that exact module. The module is
 * resolved from the real paginated admin list, and the live permission response
 * is the only source of write authority.
 *
 * The form, its validation and the request payload come from the shared module
 * editor composable, so the admin surfaces cannot diverge in their wire
 * contract. Nothing is auto-saved, and a failure keeps the whole draft on
 * screen.
 */
const route = useRoute()
const router = useRouter()

const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() =>
  typeof route.params.moduleUuid === 'string' && route.params.moduleUuid ? route.params.moduleUuid : null,
)
const isEdit = computed(() => Boolean(moduleUuid.value))

const board = ref<AdminBoard | null>(null)
const module = ref<AdminModule | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const audiences = ref<Audience[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const saved = ref(false)

const editor = useModuleEditorForm({
  boardUuid: () => boardUuid.value,
  module: () => module.value,
  audiences: () => audiences.value,
})

const guard = useEditorPageGuard(() => editor.isDirty(), {
  identityParams: ['boardUuid', 'moduleUuid'],
})

const canAuthor = computed(() =>
  isEdit.value
    ? canManageModule(permissions.value, moduleUuid.value ?? '')
    : canCreateModule(permissions.value),
)
const backToBoard = computed(() => {
  const query = moduleUuid.value ? `?section=content&module=${moduleUuid.value}` : '?section=content'
  return `/admin/boards/${boardUuid.value}${query}`
})

let loadToken = 0

async function load() {
  const token = ++loadToken
  loading.value = true
  error.value = null
  saved.value = false
  board.value = null
  module.value = null
  permissions.value = null
  audiences.value = []
  try {
    const uuid = boardUuid.value
    const moduleId = moduleUuid.value
    const [loadedBoard, loadedPermissions, modules] = await Promise.all([
      boardsApi.getAdminBoard(uuid),
      boardsApi.getMyPermissions(uuid),
      moduleId ? loadAllAdminModules(uuid) : Promise.resolve({ items: [], total: 0 }),
    ])
    if (token !== loadToken) return
    board.value = loadedBoard
    permissions.value = loadedPermissions
    module.value = moduleId ? (modules.items.find((entry) => entry.uuid === moduleId) ?? null) : null
    try {
      const audiencePage = await audiencesApi.adminList(uuid, 100, 0)
      if (token !== loadToken) return
      audiences.value = audiencePage.items
    } catch {
      // The module form preserves stored audience IDs even when the list cannot
      // be read; the backend still validates every audience on write.
      audiences.value = []
    }
    if (token !== loadToken) return
    editor.reset()
  } catch (caught) {
    if (token !== loadToken) return
    error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

watch([boardUuid, moduleUuid], () => {
  void load()
})

// A load that resolves after the page is gone must not reset a disposed form.
onUnmounted(() => {
  loadToken += 1
})

async function save() {
  saved.value = false
  const uuid = boardUuid.value
  const result = await editor.submit()
  if (!result) return
  saved.value = true
  if (!isEdit.value) {
    // A new module is not published content. Continue on the real edit route so
    // the same shared form manages the module that was just created.
    await guard.navigate(() => router.replace(`/admin/boards/${uuid}/modules/${result.uuid}/edit`))
  }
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
        {{ board?.name ?? 'Board Studio' }}
      </RouterLink>
    </div>

    <LoadingState v-if="loading" :rows="6" />
    <ErrorAlert v-else-if="error" :error="error" title="Could not load module settings">
      <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>
    <EmptyState
      v-else-if="!canAuthor"
      title="No module authoring access"
      :description="`Your effective scoped permissions do not include ${isEdit ? 'editing this module' : 'creating modules in this board'}. The backend re-checks every write.`"
    />
    <EmptyState
      v-else-if="isEdit && !module"
      title="Module not found in this board"
      description="This board does not include the module in the route. Open the module from Board Studio content."
    >
      <Button as-child variant="outline">
        <RouterLink :to="`/admin/boards/${boardUuid}?section=content`">Open Board Studio content</RouterLink>
      </Button>
    </EmptyState>

    <template v-else>
      <PageHeader
        :title="isEdit ? 'Edit module' : 'Create module'"
        :description="`${board?.name ?? 'Board'} · ${isEdit ? (module?.name ?? 'Module') : 'A module has one immutable format.'}`"
      >
        <template #actions>
          <Button as-child variant="outline">
            <RouterLink :to="backToBoard">Back to content</RouterLink>
          </Button>
        </template>
      </PageHeader>

      <Alert v-if="saved" class="mb-4 rounded-none border-status-success-border bg-status-success-surface">
        <AlertTitle>Changes saved</AlertTitle>
        <AlertDescription>Saved to the server. Task authoring is a separate step in the module.</AlertDescription>
      </Alert>
      <ErrorAlert v-if="editor.error.value" :error="editor.error.value" title="Could not save module" class="mb-4" />

      <form class="authoring-body" novalidate @submit.prevent="save">
        <ModuleEditorFields :editor="editor" :audiences="audiences" />

        <div class="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button as-child variant="ghost">
            <RouterLink :to="backToBoard">Cancel</RouterLink>
          </Button>
          <Button type="submit" :disabled="editor.pending.value">
            {{ editor.pending.value ? 'Saving…' : isEdit ? 'Save changes' : 'Create module' }}
          </Button>
        </div>
      </form>
    </template>

    <ConfirmDialog
      :open="guard.discardOpen.value"
      title="Discard module changes?"
      description="Your unsaved edits will be lost. This cannot be undone."
      confirm-label="Discard changes"
      destructive
      @update:open="(value) => { if (!value) guard.keepEditing() }"
      @confirm="guard.discardAndLeave()"
    />
  </PageContainer>
</template>
