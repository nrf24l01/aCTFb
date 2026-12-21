<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogTitle } from '@/components/ui/dialog'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import ChallengeHeader from '@/features/boards/components/challenge/ChallengeHeader.vue'
import ChallengeContent from '@/features/boards/components/challenge/ChallengeContent.vue'
import SubmissionDock from '@/features/boards/components/challenge/SubmissionDock.vue'
import ManualSubmissionForm from '@/features/boards/components/ManualSubmissionForm.vue'
import InstancePanel from '@/features/instances/components/InstancePanel.vue'
import SubmissionHistory from '@/features/boards/components/SubmissionHistory.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { filesApi } from '@/features/files/api'
import { canManageModuleTasks } from '@/features/boards/permissions'
import { announceTaskChanged, useTaskRevalidation } from '@/features/boards/taskInvalidation'
import { isApiError } from '@/shared/api/errors'
import { useDirtyNavigationGuard } from '@/features/boards/useDirtyNavigationGuard'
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
const { t } = useI18n()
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
const isManualReview = computed(() => task.value?.type === 'MANUAL' || task.value?.type === 'INSTANCE')
const isFlagTask = computed(() => task.value?.type === 'FLAG')
const hasRuntime = computed(() => task.value?.type === 'INSTANCE' || task.value?.instance.required === true)

/**
 * §1: an unrecognizable answer/runtime combination is a configuration error
 * with a support reference — never a fallback report form and never a guessed
 * workflow. The server validates on write; this guards stale or hand-edited
 * records too.
 */
const taskConfigError = computed(() => {
  const current = task.value
  if (!current) return null
  const checker = current.submission.checker
  const mode = current.submission.mode
  if (current.type === 'FLAG' && (checker !== 'AUTOMATIC' || mode !== 'TEXT')) {
    return { reference: current.uuid }
  }
  if ((current.type === 'MANUAL' || current.type === 'INSTANCE') && checker !== 'MANUAL') {
    return { reference: current.uuid }
  }
  if (current.type === 'EXTENSION' && checker !== 'PLUGIN') {
    return { reference: current.uuid }
  }
  return null
})

/**
 * The caller's own latest review state from the authoritative history (the
 * server returns submissions newest first). Solved tasks carry no resting
 * review state.
 */
const ownReviewStatus = computed<'PENDING_REVIEW' | 'REJECTED' | null>(() => {
  if (task.value?.solved) return null
  const latest = submissions.value[0]?.status
  return latest === 'PENDING_REVIEW' || latest === 'REJECTED' ? latest : null
})

/** Focus target: the ChallengeHeader title, or the loading fallback heading. */
const challengeHeading = ref<{ focus: (options?: FocusOptions) => void } | null>(null)
const fallbackHeading = ref<HTMLElement | null>(null)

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
      if (isDialog.value && id === loadId) {
        if (task.value) challengeHeading.value?.focus({ preventScroll: true })
        else fallbackHeading.value?.focus({ preventScroll: true })
      }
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
    <!-- RF10: the back context aligns to the same centered column as the
         header, content and dock for ordinary FLAG tasks. -->
    <nav
      v-if="!isDialog"
      class="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
      :class="isFlagTask ? 'standalone-column' : ''"
      :aria-label="t('boards.taskNavigation')"
    >
      <RouterLink :to="`/boards/${boardUuid}`" class="text-muted-foreground underline decoration-border underline-offset-4">
        {{ t('boards.board') }}
      </RouterLink>
      <span class="text-muted-foreground">/</span>
      <RouterLink
        :to="`/boards/${boardUuid}/modules/${moduleUuid}`"
        class="text-muted-foreground underline decoration-border underline-offset-4"
      >
        {{ module?.name ?? t('boards.module') }}
      </RouterLink>
      <span class="text-muted-foreground">/</span>
      <span>{{ task?.title ?? t('boards.task') }}</span>
    </nav>

    <!-- The overlay always renders its title, so the dialog keeps an accessible
         name while the read is loading, denied or failed. -->
    <template v-if="isDialog">
      <ChallengeHeader v-if="task" ref="challengeHeading" :task="task" :standalone-href="canonicalUrl" />
      <header v-else class="shrink-0 border-b border-border px-5 pb-3 pt-3" data-slot="challenge-header-loading">
        <DialogTitle as-child>
          <h2 ref="fallbackHeading" data-task-heading tabindex="-1" class="text-2xl font-semibold tracking-tight">{{ t('boards.task') }}</h2>
        </DialogTitle>
      </header>
    </template>

    <div
      :class="isDialog ? 'task-dialog__body min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4' : ''"
      data-slot="task-reader-body"
    >
      <LoadingState v-if="loading" :rows="6" />

      <ErrorAlert v-else-if="error" :error="error" :title="t('boards.taskPage.loadFailed')">
        <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
      </ErrorAlert>

      <template v-else-if="task">
        <header v-if="!isDialog" class="mb-4 border-b border-border pb-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 data-task-heading class="text-2xl font-semibold tracking-tight break-words">{{ task.title }}</h1>
              <p class="mt-1 text-sm text-muted-foreground">
                {{ t('challenges.taskCategoryPoints', { category: task.category, count: task.points }, task.points) }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button v-if="canEdit" as-child variant="outline" size="sm">
                <RouterLink :to="`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}/edit`">{{ t('boards.taskPage.edit') }}</RouterLink>
              </Button>
            </div>
          </div>
        </header>

        <Alert v-if="isPreview" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>{{ t('boards.organizerPreview') }}</AlertTitle>
          <AlertDescription>
            {{ t('boards.organizerPreviewBody') }}
          </AlertDescription>
        </Alert>
        <Alert v-else-if="!isAuthenticated" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>{{ t('auth.signInToSubmit') }}</AlertTitle>
          <AlertDescription>
            <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }" class="underline underline-offset-4">{{ t('auth.signIn') }}</RouterLink>
            {{ t('auth.signInToSubmitBody') }}
          </AlertDescription>
        </Alert>
        <Alert v-else-if="task.status === 'LOCKED'" class="mb-4 rounded-none border-gold/60 bg-black">
          <AlertTitle>{{ t('boards.notAvailableYet') }}</AlertTitle>
          <AlertDescription>{{ t('boards.notAvailableBody') }}</AlertDescription>
        </Alert>

        <!-- §1: an unrecognizable combination is a configuration error with a
             support reference — no fallback form is ever shown. -->
        <Alert
          v-if="taskConfigError"
          data-slot="task-config-error"
          class="mb-4 rounded-none border-destructive/60"
        >
          <AlertTitle>{{ t('boards.taskPage.configError') }}</AlertTitle>
          <AlertDescription>
            {{ t('boards.taskPage.configErrorBody') }}
            <code class="font-mono">{{ taskConfigError.reference }}</code>
          </AlertDescription>
        </Alert>

        <!-- V4: ordinary FLAG tasks read in one centered column — content, then
             the dock below it. Runtime and specialized tasks keep the
             purpose-built workspace. -->
        <div v-else-if="isFlagTask" data-slot="standalone-column" class="standalone-column">
          <ChallengeContent :task="task" @download="downloadAttachment" />
          <!-- FLAG with runtime: condition -> instance panel -> flag dock (§1 table). -->
          <InstancePanel
            v-if="isParticipant && hasRuntime"
            :key="`instance-${task.uuid}`"
            :board-uuid="boardUuid"
            :module-uuid="moduleUuid"
            :task="task"
            class="mt-6"
            @changed="load"
          />
          <SubmissionDock
            v-if="isParticipant"
            :key="task.uuid"
            class="mt-6"
            :board-uuid="boardUuid"
            :module-uuid="moduleUuid"
            :task="task"
            :submissions="submissions"
            :history-loading="historyLoading"
            @submitted="onSubmitted"
            @reconcile="refreshTask"
          />
          <p v-else class="mt-6 text-sm text-muted-foreground">
            {{ t('boards.submissionAfterJoin') }}
          </p>
        </div>

        <!-- §1 target table: MANUAL (including legacy INSTANCE) with a runtime
             reads in one column: condition -> instance panel -> configured
             report form -> review history. No two-column workspace. -->
        <div v-else-if="!taskConfigError" class="space-y-6" data-slot="workspace">
          <div class="space-y-6" data-slot="workspace-main" :class="isManualReview && !isDialog ? 'mx-auto max-w-4xl' : ''">
            <ChallengeContent :task="task" @download="downloadAttachment" />

            <InstancePanel
              v-if="isParticipant && hasRuntime && isManualReview"
              :key="`instance-manual-${task.uuid}`"
              :board-uuid="boardUuid"
              :module-uuid="moduleUuid"
              :task="task"
              @changed="load"
            />

            <ManualSubmissionForm
              v-if="isParticipant && isManualReview"
              ref="manualForm"
              :key="task.uuid"
              :board-uuid="boardUuid"
              :module-uuid="moduleUuid"
              :task="task"
              :own-review-status="ownReviewStatus"
              @submitted="onSubmitted"
            />
            <p v-else-if="isParticipant && !isManualReview" class="text-sm text-muted-foreground">
              {{ t('challenges.useSpecialized') }}
            </p>
            <p v-else-if="!isParticipant" class="text-sm text-muted-foreground">
              {{ t('boards.submissionAndInstanceAfterJoin') }}
            </p>
          </div>
        </div>

        <section v-if="isParticipant && task.type !== 'FLAG'" class="mt-6" aria-labelledby="history-heading">
          <h2 id="history-heading" class="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('submissions.historyHeading') }}
          </h2>
          <SubmissionHistory
            :submissions="submissions"
            :loading="historyLoading"
            :show-submitted-text="isManualReview && task.submission.checker === 'MANUAL'"
            @download="downloadOwnFile"
          />
          <ErrorAlert v-if="historyError" :error="historyError" :title="t('boards.taskPage.historyFailed')" class="mt-3" />
        </section>
      </template>
    </div>

    <ConfirmDialog
      v-if="!isDialog"
      :open="discardOpen"
      :title="t('boards.workspace.discardTitle')"
      :description="t('boards.workspace.standaloneDiscardBody')"
      :confirm-label="t('boards.workspace.discardConfirm')"
      destructive
      @update:open="(open) => { if (!open) guard?.stay() }"
      @confirm="guard?.discard()"
    />
  </PageContainer>
</template>

<style scoped>
/*
 * V4 standalone FLAG layout: one centered reading column of 760–1000px —
 * header, challenge content, then the dock below. The overlay reuses the same
 * column inside its constrained body, so both variants share one structure.
 */
.standalone-column {
  max-width: 55rem;
  margin-inline: auto;
}

/*
 * The overlay header is programmatically focused on open. It is a heading, not
 * an input: no focus ring that would read as a text field.
 */
.task-dialog__title:focus,
.task-dialog__title:focus-visible {
  outline: none;
}
</style>
