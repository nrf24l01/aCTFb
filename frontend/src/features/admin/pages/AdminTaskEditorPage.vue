<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import TaskAttachmentsPanel from '@/features/admin/components/TaskAttachmentsPanel.vue'
import TaskEditorContentFields from '@/features/admin/components/task-editor/TaskEditorContentFields.vue'
import TaskEditorEnvironmentFields from '@/features/admin/components/task-editor/TaskEditorEnvironmentFields.vue'
import TaskEditorSettingsFields from '@/features/admin/components/task-editor/TaskEditorSettingsFields.vue'
import TaskEditorSubmissionFields from '@/features/admin/components/task-editor/TaskEditorSubmissionFields.vue'
import TaskEditorAnswerFields from '@/features/admin/components/task-editor/TaskEditorAnswerFields.vue'
import TaskEditorRuntimeFields from '@/features/admin/components/task-editor/TaskEditorRuntimeFields.vue'
import { useTaskEditorForm } from '@/features/admin/components/task-editor/useTaskEditorForm'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'
import { loadAllAdminModules } from '@/features/admin/studio/loadAllAdminModules'
import { boardsApi } from '@/features/boards/api/boards'
import { hasModulePermission } from '@/features/boards/permissions'
import type {
  AdminBoard,
  AdminModule,
  AdminTask,
  BoardPermissionsResponse,
} from '@/shared/types/api'

/**
 * Dedicated task authoring page.
 *
 * Loads the real board, the real paginated module list (for the persisted
 * instance policy) and, when editing, the real admin task. All write authority
 * stays server-side; the page only hides what live scoped permissions deny.
 */
const route = useRoute()
const router = useRouter()

const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
const taskUuid = computed(() => (typeof route.params.taskUuid === 'string' ? route.params.taskUuid : null))
const isEdit = computed(() => Boolean(taskUuid.value))

const board = ref<AdminBoard | null>(null)
const module = ref<AdminModule | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const loadedTask = ref<AdminTask | null>(null)
const loading = ref(true)
const error = ref<unknown>(null)
const saved = ref(false)
const activeTab = ref('content')

const editor = useTaskEditorForm({
  boardUuid: () => boardUuid.value,
  moduleUuid: () => moduleUuid.value,
  task: () => loadedTask.value,
  allowedTaskTypes: () => module.value?.allowedTaskTypes,
  instanceSettings: () => module.value?.taskInstanceSettings,
})

/**
 * Task identity is the whole route scope: another board, module or task is a
 * different draft. A same-record param change reuses this component, so the
 * shared guard blocks it while the form is dirty instead of letting the reload
 * watcher overwrite the author's work.
 */
const guard = useEditorPageGuard(() => editor.isDirty(), {
  identityParams: ['boardUuid', 'moduleUuid', 'taskUuid'],
})

const backToBoard = computed(
  () => `/admin/boards/${boardUuid.value}?section=content&module=${moduleUuid.value}`,
)
const canManageTasks = computed(
  () => hasModulePermission(permissions.value, moduleUuid.value, 'module.tasks.manage'),
)
/** Only native task formats are authored here; specialized modules keep their own workspace. */
const supportsNativeTasks = computed(
  () =>
    module.value?.type === 'TASKS' &&
    module.value.allowedTaskTypes.some((type) => ['FLAG', 'MANUAL', 'INSTANCE'].includes(type)),
)
const tabs = computed(() =>
  [
    { value: 'content', label: 'Content' },
    { value: 'submission', label: 'Submission' },
    { value: 'files', label: 'Files' },
    { value: 'settings', label: 'Settings' },
    ...(editor.needsInstance.value ? [{ value: 'runtime', label: 'Runtime' }] : []),
  ],
)

let loadToken = 0

async function load() {
  const token = ++loadToken
  loading.value = true
  error.value = null
  saved.value = false
  loadedTask.value = null
  module.value = null
  board.value = null
  permissions.value = null
  try {
    // Snapshot the whole route scope before any await: a route change during a
    // load must never make this request read a UUID from the next location.
    const uuid = boardUuid.value
    const moduleId = moduleUuid.value
    const taskId = taskUuid.value
    const [loadedBoard, loadedPermissions, modules] = await Promise.all([
      boardsApi.getAdminBoard(uuid),
      boardsApi.getMyPermissions(uuid),
      loadAllAdminModules(uuid),
    ])
    const found = modules.items.find((entry) => entry.uuid === moduleId) ?? null
    const task = taskId ? await boardsApi.getAdminTask(uuid, moduleId, taskId) : null
    if (token !== loadToken) return
    board.value = loadedBoard
    permissions.value = loadedPermissions
    module.value = found
    loadedTask.value = task
    if (found) editor.reset()
  } catch (caught) {
    if (token !== loadToken) return
    error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

watch([boardUuid, moduleUuid, taskUuid], () => {
  void load()
})

// A load that resolves after the page is gone must not reset a disposed form.
onUnmounted(() => {
  loadToken += 1
})

const problemOrder: Array<{ key: string; tab: string; field: string }> = [
  { key: 'title', tab: 'content', field: 'task-title' },
  { key: 'category', tab: 'content', field: 'task-category' },
  { key: 'description', tab: 'content', field: 'task-description' },
  { key: 'points', tab: 'settings', field: 'task-points' },
  { key: 'answers', tab: 'submission', field: 'task-answers' },
  { key: 'policy', tab: 'submission', field: 'task-choice' },
  { key: 'instance', tab: 'runtime', field: 'task-instance-approved' },
]

/** Moves focus to the section that owns the first rejected field. */
async function focusFirstProblem() {
  const first = problemOrder.find((entry) =>
    entry.key === 'description'
      ? Boolean(editor.descriptionError.value)
      : Boolean(editor.problems.value[entry.key]),
  )
  if (!first) return
  activeTab.value = first.tab
  await nextTick()
  document.getElementById(first.field)?.focus()
}

async function save(replacementConfirmed = false, conversionConfirmed = false) {
  saved.value = false
  // Capture the scope this draft belongs to before the write.
  const boardId = boardUuid.value
  const moduleId = moduleUuid.value
  const result = await editor.submit(replacementConfirmed, conversionConfirmed)
  if (!result) {
    // A client-side rejection has no API error; a server rejection keeps its
    // message and the entire draft, including untouched sections.
    if (!editor.error.value) await focusFirstProblem()
    return
  }
  saved.value = true
  if (!isEdit.value) {
    // Saving a new draft is not publishing. Move to the real edit route so the
    // draft can be continued, with attachments, on the same shared form.
    await guard.navigate(() =>
      router.replace(`/admin/boards/${boardId}/modules/${moduleId}/tasks/${result.uuid}/edit`),
    )
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <PageContainer>
    <ConfirmDialog
      :open="editor.conversionConfirmOpen.value"
      :title="`Convert from ${editor.task.value?.type ?? 'the current type'} to ${editor.form.type}?`"
      description="The answer method changes: existing review history and verdicts are preserved, pending reviews are never discarded, and you can convert back at any time as the rollback path."
      confirm-label="Convert and save"
      destructive
      :pending="editor.pending.value"
      @update:open="(open) => { editor.conversionConfirmOpen.value = open }"
      @confirm="save(false, true)"
    />
    <ConfirmDialog
      :open="editor.replacementConfirmOpen.value"
      title="Replace accepted answers?"
      description="This replaces all configured accepted answers for this task. Existing answers cannot be recovered from this editor."
      confirm-label="Replace answers"
      destructive
      :pending="editor.pending.value"
      @update:open="(open) => { editor.replacementConfirmOpen.value = open }"
      @confirm="save(true)"
    />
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
    <ErrorAlert v-else-if="error" :error="error" title="Could not load the task editor">
      <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>
    <EmptyState
      v-else-if="!canManageTasks"
      title="No task authoring access"
      :description="`Your effective scoped permissions do not include managing tasks in this module. The backend re-checks every write.`"
    />
    <EmptyState
      v-else-if="!module"
      title="Module not found in this board"
      description="This board does not include the module in the route. Open the module from Board Studio content."
    >
      <Button as-child variant="outline">
        <RouterLink :to="`/admin/boards/${boardUuid}?section=content`">Open Board Studio content</RouterLink>
      </Button>
    </EmptyState>
    <EmptyState
      v-else-if="!supportsNativeTasks"
      title="This module format has its own workspace"
      description="Pentest, Attack & Defense and extension modules are authored through their own module workspace, not the native task editor."
    >
      <Button as-child variant="outline">
        <RouterLink :to="backToBoard">Back to content</RouterLink>
      </Button>
    </EmptyState>

    <template v-else>
      <PageHeader
        :title="isEdit ? 'Edit task' : 'New task'"
        :description="`${board?.name ?? 'Board'} · ${module.name}`"
      >
        <template #actions>
          <Button as-child variant="outline">
            <RouterLink :to="backToBoard">Back to content</RouterLink>
          </Button>
        </template>
      </PageHeader>

      <Alert v-if="saved" class="mb-4 rounded-none border-status-success-border bg-status-success-surface">
        <AlertTitle>Changes saved</AlertTitle>
        <AlertDescription>Saved to the server. Publishing is a separate action in the task list.</AlertDescription>
      </Alert>
      <ErrorAlert v-if="editor.error.value" :error="editor.error.value" title="Could not save task" class="mb-4" />

      <form novalidate @submit.prevent="save()">
        <Tabs v-model="activeTab" class="gap-4">
          <TabsList variant="line" class="h-auto! flex-wrap justify-start gap-1">
            <TabsTrigger v-for="tab in tabs" :key="tab.value" :value="tab.value">
              {{ tab.label }}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="content" class="space-y-5">
            <TaskEditorContentFields :editor="editor" show-category />
          </TabsContent>

          <TabsContent value="submission" class="space-y-5">
            <TaskEditorAnswerFields :editor="editor" />
            <TaskEditorSubmissionFields :editor="editor" part="text" />
            <p v-if="editor.form.type === 'FLAG'" class="text-xs text-muted-foreground">
              Flag answers are checked automatically by the server. Set the visibility in Settings; publishing is a
              separate action.
            </p>
          </TabsContent>

          <TabsContent value="files" class="space-y-5">
            <TaskEditorSubmissionFields v-if="editor.form.type !== 'FLAG'" :editor="editor" part="files" />
            <TaskAttachmentsPanel
              v-if="editor.task.value"
              :board-uuid="boardUuid"
              :module-uuid="moduleUuid"
              :task="editor.task.value"
            />
            <p v-else class="text-sm text-muted-foreground">
              Task attachments are added after the draft is saved. Save the draft first, then attach files here.
            </p>
          </TabsContent>

          <TabsContent value="settings" class="space-y-5">
            <TaskEditorSettingsFields :editor="editor" part="identity" :show-category="false" />
            <TaskEditorSettingsFields :editor="editor" part="state" />
            <TaskEditorEnvironmentFields
              v-if="editor.form.type === 'FLAG' || editor.form.type === 'MANUAL'"
              :editor="editor"
            />
          </TabsContent>

          <TabsContent v-if="editor.needsInstance.value" value="runtime" class="space-y-5">
            <TaskEditorRuntimeFields :editor="editor" part="all" />
          </TabsContent>
        </Tabs>

        <div class="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button as-child variant="ghost">
            <RouterLink :to="backToBoard">Cancel</RouterLink>
          </Button>
          <Button type="submit" :disabled="editor.pending.value">
            {{ editor.pending.value ? 'Saving…' : isEdit ? 'Save changes' : 'Save draft' }}
          </Button>
        </div>
      </form>
    </template>

    <ConfirmDialog
      :open="guard.discardOpen.value"
      title="Discard task changes?"
      description="Your unsaved edits, including any typed answers or secrets, will be lost. This cannot be undone."
      confirm-label="Discard changes"
      destructive
      @update:open="(value) => { if (!value) guard.keepEditing() }"
      @confirm="guard.discardAndLeave()"
    />
  </PageContainer>
</template>
