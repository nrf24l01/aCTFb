<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router'
import { ExternalLinkIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogTitle } from '@/components/ui/dialog'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import FlagSubmitForm from '@/features/boards/components/FlagSubmitForm.vue'
import ManualSubmissionForm from '@/features/boards/components/ManualSubmissionForm.vue'
import InstancePanel from '@/features/instances/components/InstancePanel.vue'
import SubmissionHistory from '@/features/boards/components/SubmissionHistory.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { filesApi } from '@/features/files/api'
import { canManageModuleTasks } from '@/features/boards/permissions'
import { taskTypeLabel } from '@/features/boards/format'
import { announceTaskChanged, useTaskRevalidation } from '@/features/boards/taskInvalidation'
import { isApiError } from '@/shared/api/errors'
import { useDirtyNavigationGuard } from '@/features/boards/useDirtyNavigationGuard'
import { renderMarkdown } from '@/shared/lib/markdown'
import { formatBytes } from '@/shared/lib/format'
import { useSession } from '@/features/auth/session'
import type { Board, BoardPermissionsResponse, FileRef, Module, Submission, Task } from '@/shared/types/api'

/**
 * The single task reader.
 *
 * `variant="standalone"` renders the canonical `/boards/:b/modules/:m/tasks/:t`
 * page. `variant="dialog"` renders the same read, forms, verdicts and history
 * inside the module overlay; the parent passes the explicit `taskUuid` instead
 * of a route param. Both variants share every load, submit and refresh path so
 * there is exactly one composer and one verdict implementation.
 */
const route = useRoute()
const props = withDefaults(
  defineProps<{
    /** Explicit task identity for the overlay; the standalone page uses the route. */
    taskUuid?: string
    variant?: 'standalone' | 'dialog'
  }>(),
  { variant: 'standalone' },
)
const emit = defineEmits<{ submitted: [] }>()
const { state } = useSession()
const isDialog = computed(() => props.variant === 'dialog')
const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
const taskUuid = computed(() =>
  props.taskUuid ?? (typeof route.params.taskUuid === 'string' ? route.params.taskUuid : ''),
)
const canonicalUrl = computed(
  () => `/boards/${boardUuid.value}/modules/${moduleUuid.value}/tasks/${taskUuid.value}`,
)

const task = ref<Task | null>(null)
const board = ref<Board | null>(null)
const module = ref<Module | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const submissions = ref<Submission[]>([])
const loading = ref(true)
const historyLoading = ref(false)
const error = ref<unknown>(null)
const historyError = ref<unknown>(null)
let loadId = 0
let refreshId = 0
let alive = true
const heading = ref<HTMLElement | null>(null)
const manualForm = ref<{ dirty?: boolean; isDirty?: () => boolean } | null>(null)
onBeforeUnmount(() => { alive = false; loadId += 1 })

const isAuthenticated = computed(() => state.status === 'authenticated')
// The backend's read scope is authoritative. `preview` means this read is a
// staff management preview: own-submission history and every participation-gated
// action are unavailable, even when the caller still has a participant row whose
// access group was revoked. `canParticipate` is live eligibility.
const isPreview = computed(() => task.value?.preview === true)
const isParticipant = computed(() => task.value?.canParticipate === true && !isPreview.value)
const canEdit = computed(
  () =>
    (state.user?.roles.includes('admin') ?? false) ||
    canManageModuleTasks(permissions.value, moduleUuid.value),
)
const description = computed(() => renderMarkdown(task.value?.description ?? ''))
const isManualReview = computed(() => task.value?.type === 'MANUAL' || task.value?.type === 'INSTANCE')
const hasRuntime = computed(() => task.value?.type === 'INSTANCE' || task.value?.instance.required === true)
const hasAside = computed(() => task.value?.type === 'FLAG' || hasRuntime.value)

/** Unsaved manual work blocks an implicit dismissal of the overlay. */
const dirty = computed(() => manualForm.value?.dirty === true)
function isDirty(): boolean {
  return dirty.value || manualForm.value?.isDirty?.() === true
}
defineExpose({ dirty, isDirty })

/**
 * The overlay variant is protected by the module workspace, which owns the
 * overlay route. A standalone page owns its own navigation, so it needs the
 * same policy: a dirty manual answer aborts a Back or a link and asks first.
 * Registering a second guard inside the overlay would double-prompt on the
 * module record, so this is standalone-only.
 */
const guard = isDialog.value ? null : useDirtyNavigationGuard({ isDirty })
const discardOpen = guard?.confirmOpen ?? ref(false)
if (guard) {
  onBeforeRouteUpdate((to) =>
    guard.consumeBypass(to.fullPath) || guard.allow({ fullPath: to.fullPath, fallback: 'push' }))
  onBeforeRouteLeave((to) =>
    guard.consumeBypass(to.fullPath) || guard.allow({ fullPath: to.fullPath, fallback: 'push' }))
}

async function loadHistory(id = loadId) {
  historyLoading.value = true
  historyError.value = null
  try {
    const page = await boardsApi.listMySubmissions(boardUuid.value, moduleUuid.value, taskUuid.value, {
      limit: 100,
    })
    if (id !== loadId) return
    submissions.value = page.items
  } catch (caught) {
    if (id === loadId) historyError.value = caught
  } finally {
    if (id === loadId) historyLoading.value = false
  }
}

async function load() {
  const id = ++loadId
  loading.value = true
  error.value = null
  historyError.value = null
  task.value = null
  board.value = null
  module.value = null
  permissions.value = null
  submissions.value = []
  try {
    const [loadedBoard, loadedModule, loadedTask] = await Promise.all([
      boardsApi.getBoard(boardUuid.value),
      boardsApi.getModule(boardUuid.value, moduleUuid.value),
      boardsApi.getTask(boardUuid.value, moduleUuid.value, taskUuid.value),
    ])
    if (id !== loadId) return
    board.value = loadedBoard
    module.value = loadedModule
    task.value = loadedTask
    try {
      const loaded = await boardsApi.getMyPermissions(boardUuid.value)
      if (id !== loadId) return
      permissions.value = loaded
    } catch {
      if (id !== loadId) return
      permissions.value = null
    }
    if (loadedTask.canParticipate === true && loadedTask.preview !== true) {
      await loadHistory(id)
    } else {
      // A preview (or an ineligible reader) must not call own-history at all:
      // that endpoint is participation-gated and would surface a false error.
      submissions.value = []
      historyLoading.value = false
    }
  } catch (caught) {
    if (id !== loadId) return
    error.value = caught
  } finally {
    if (id === loadId) {
      loading.value = false
      await nextTick()
      // The overlay moves focus to its meaningful heading; the standalone page
      // leaves focus where the participant put it.
      if (isDialog.value && id === loadId) heading.value?.focus({ preventScroll: true })
    }
  }
}

async function downloadAttachment(file: FileRef) {
  if (!task.value) return
  try {
    const response = await filesApi.downloadTaskAttachment(
      boardUuid.value,
      moduleUuid.value,
      task.value.uuid,
      file.uuid,
    )
    window.open(response.url, '_blank', 'noopener,noreferrer')
  } catch (caught) {
    historyError.value = caught
  }
}

async function downloadOwnFile(submissionUuid: string, file: FileRef) {
  if (!task.value) return
  try {
    const response = await filesApi.downloadOwnTaskSubmissionFile(
      boardUuid.value,
      moduleUuid.value,
      task.value.uuid,
      submissionUuid,
      file.uuid,
    )
    window.open(response.url, '_blank', 'noopener,noreferrer')
  } catch (caught) {
    historyError.value = caught
  }
}

async function refreshTask() {
  if (!alive || !isAuthenticated.value || !task.value || loading.value) return
  const id = loadId
  const request = ++refreshId
  try {
    const fresh = await boardsApi.getTask(boardUuid.value, moduleUuid.value, taskUuid.value)
    if (id !== loadId || request !== refreshId) return
    task.value = fresh
    error.value = null
    if (fresh.canParticipate && !fresh.preview) await loadHistory(id)
    else submissions.value = []
  } catch (caught) {
    if (id !== loadId || request !== refreshId) return
    if (isApiError(caught) && [401, 403, 404].includes(caught.status)) {
      task.value = null
      board.value = null
      module.value = null
      permissions.value = null
      submissions.value = []
      error.value = caught
    } else {
      // Transport failures are not revocation: retain permitted content/draft.
      historyError.value = caught
    }
  }
}

async function onSubmitted() {
  if (!alive) return
  announceTaskChanged(state.user?.uuid ?? null, {
    boardUuid: boardUuid.value,
    moduleUuid: moduleUuid.value,
    taskUuid: taskUuid.value,
  })
  const id = loadId
  await refreshTask()
  // The canonical response is the only source of the new score: the parent
  // revalidates the affected module/progress without an optimistic update.
  if (id === loadId) emit('submitted')
}

const accountKey = computed(() =>
  isAuthenticated.value ? `user:${state.user?.uuid ?? 'unknown'}` : state.status,
)
let revalidation: ReturnType<typeof useTaskRevalidation> | undefined
watch(accountKey, () => {
  revalidation?.dispose()
  revalidation = useTaskRevalidation({
    accountId: () => isAuthenticated.value ? state.user?.uuid ?? null : null,
    currentScope: () => ({ boardUuid: boardUuid.value, moduleUuid: moduleUuid.value }),
    revalidate: (ids) => {
      if (!ids.taskUuid || ids.taskUuid === taskUuid.value) void refreshTask()
    },
  })
}, { immediate: true, flush: 'sync' })
onBeforeUnmount(() => revalidation?.dispose())

watch([boardUuid, moduleUuid, taskUuid, accountKey], (_next, previous) => {
  loadId += 1
  refreshId += 1
  task.value = null
  board.value = null
  module.value = null
  permissions.value = null
  submissions.value = []
  error.value = null
  historyError.value = null
  historyLoading.value = false
  loading.value = false
  if (!previous?.length || previous[3] === accountKey.value || isAuthenticated.value) void load()
}, { immediate: true, flush: 'sync' })
</script>

<template>
  <PageContainer
    :fluid="isDialog"
    data-slot="task-reader"
    :data-variant="variant"
    :class="isDialog ? 'flex min-h-0 flex-1 flex-col px-0 py-0 sm:px-0' : ''"
  >
    <nav
      v-if="!isDialog"
      class="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
      aria-label="Task navigation"
    >
      <RouterLink :to="`/boards/${boardUuid}`" class="text-muted-foreground underline decoration-border underline-offset-4">
        Board
      </RouterLink>
      <span class="text-muted-foreground">/</span>
      <RouterLink
        :to="`/boards/${boardUuid}/modules/${moduleUuid}`"
        class="text-muted-foreground underline decoration-border underline-offset-4"
      >
        {{ module?.name ?? 'Module' }}
      </RouterLink>
      <span class="text-muted-foreground">/</span>
      <span>{{ task?.title ?? 'Task' }}</span>
    </nav>

    <!-- The overlay always renders its title, so the dialog keeps an accessible
         name while the read is loading, denied or failed. -->
    <header
      v-if="isDialog"
      class="task-dialog__header shrink-0 border-b border-border bg-popover px-5 py-3"
      data-slot="task-dialog-header"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p v-if="task?.category" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ task.category }}
          </p>
          <DialogTitle as-child>
            <h2
              ref="heading"
              data-task-heading
              tabindex="-1"
              class="task-dialog__title mt-0.5 text-xl leading-7 font-semibold tracking-tight break-words"
            >
              {{ task?.title ?? 'Task' }}
            </h2>
          </DialogTitle>
          <div v-if="task" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span class="font-semibold text-foreground tabular-nums">
              {{ task.points }} points
            </span>
            <StatusPill :status="task.status" />
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1 pr-10">
          <Button v-if="task" as-child variant="ghost" size="sm" class="max-sm:px-2">
            <a
              :href="canonicalUrl"
              target="_blank"
              rel="noopener"
              :aria-label="`Open ${task.title} in new tab`"
            >
              <ExternalLinkIcon aria-hidden="true" class="size-4" />
              <span class="max-sm:sr-only">Open in new tab</span>
            </a>
          </Button>
        </div>
      </div>
    </header>

    <div
      :class="isDialog ? 'task-dialog__body min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4' : ''"
      data-slot="task-reader-body"
    >
      <LoadingState v-if="loading" :rows="6" />

      <ErrorAlert v-else-if="error" :error="error" title="Could not load task">
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </ErrorAlert>

      <template v-else-if="task">
        <header v-if="!isDialog" class="mb-4 border-b border-border pb-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 ref="heading" data-task-heading class="text-2xl font-semibold tracking-tight break-words">{{ task.title }}</h1>
              <p class="mt-1 text-sm text-muted-foreground">
                {{ task.category }} · {{ task.points }} points
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <StatusPill :status="task.status" />
              <Badge variant="outline" class="rounded-none">{{ taskTypeLabel(task.type) }}</Badge>
              <Button v-if="canEdit" as-child variant="outline" size="sm">
                <RouterLink :to="`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}/edit`">Edit task</RouterLink>
              </Button>
            </div>
          </div>
        </header>

        <Alert v-if="isPreview" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>Organizer preview — participant access is unavailable</AlertTitle>
          <AlertDescription>
            You are reading this task as staff. Submission, instance actions and your own history need live board
            participation, so they are not offered here.
          </AlertDescription>
        </Alert>
        <Alert v-else-if="!isAuthenticated" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>Sign in to submit</AlertTitle>
          <AlertDescription>
            <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }" class="underline underline-offset-4">Sign in</RouterLink>
            to submit an answer or start an instance.
          </AlertDescription>
        </Alert>
        <Alert v-else-if="task.status === 'LOCKED'" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>Not available yet</AlertTitle>
          <AlertDescription>The board, module or schedule does not allow submissions right now.</AlertDescription>
        </Alert>

        <div :class="hasAside ? 'workspace-layout workspace-layout--task' : 'space-y-6'" data-slot="workspace">
          <div class="workspace-main space-y-6" data-slot="workspace-main">
            <section aria-label="Task description">
              <!-- Sanitised by renderMarkdown. -->
              <article class="markdown-body workspace-prose space-y-3 text-base" v-html="description" />
              <p v-if="!task.description" class="text-sm text-muted-foreground">No description.</p>
            </section>

            <section v-if="task.attachments.length > 0" class="space-y-3" aria-labelledby="attachments-heading">
              <h2 id="attachments-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Task files
              </h2>
              <ul class="space-y-2">
                <li v-for="file in task.attachments" :key="file.uuid" class="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span class="min-w-0">
                    <span class="font-medium break-words">{{ file.filename }}</span>
                    <span class="ml-2 text-xs text-muted-foreground">{{ formatBytes(file.size) }}</span>
                  </span>
                  <Button variant="outline" size="sm" @click="downloadAttachment(file)">Download</Button>
                </li>
              </ul>
            </section>

            <ManualSubmissionForm
              v-if="isParticipant && isManualReview"
              ref="manualForm"
              :key="task.uuid"
              :board-uuid="boardUuid"
              :module-uuid="moduleUuid"
              :task="task"
              :class="isDialog ? '' : 'max-w-4xl'"
              @submitted="onSubmitted"
            />
          </div>

          <div v-if="hasAside" class="workspace-aside space-y-4" data-slot="workspace-aside">
            <template v-if="isParticipant">
              <FlagSubmitForm
                v-if="task.type === 'FLAG'"
                :key="task.uuid"
                :board-uuid="boardUuid"
                :module-uuid="moduleUuid"
                :task="task"
                @submitted="onSubmitted"
              />
              <p v-else-if="!isManualReview" class="text-sm text-muted-foreground">
                Use the module-specific workflow for this task.
              </p>
              <InstancePanel
                v-if="hasRuntime"
                :board-uuid="boardUuid"
                :module-uuid="moduleUuid"
                :task="task"
                @changed="load"
              />
            </template>
            <p v-else class="text-sm text-muted-foreground">
              Submission and instance actions are available after joining the board.
            </p>
          </div>
        </div>

        <section v-if="isParticipant" class="mt-6" aria-labelledby="history-heading">
          <h2 id="history-heading" class="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Your submissions
          </h2>
          <SubmissionHistory
            :submissions="submissions"
            :loading="historyLoading"
            :show-submitted-text="isManualReview && task.submission.checker === 'MANUAL'"
            @download="downloadOwnFile"
          />
          <ErrorAlert v-if="historyError" :error="historyError" title="Could not load submission history" class="mt-3" />
        </section>
      </template>
    </div>

    <ConfirmDialog
      v-if="!isDialog"
      :open="discardOpen"
      title="Discard your unsaved answer?"
      description="This answer has not been submitted. Leaving this page loses the text you entered."
      confirm-label="Discard answer"
      destructive
      @update:open="(open) => { if (!open) guard?.stay() }"
      @confirm="guard?.discard()"
    />
  </PageContainer>
</template>

<style scoped>
/*
 * The overlay header is programmatically focused on open. It is a heading, not
 * an input: no focus ring that would read as a text field.
 */
.task-dialog__title:focus,
.task-dialog__title:focus-visible {
  outline: none;
}

.task-dialog__header {
  padding-top: max(0.75rem, env(safe-area-inset-top));
}
</style>
