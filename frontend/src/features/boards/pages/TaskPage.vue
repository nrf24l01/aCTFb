<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { renderMarkdown } from '@/shared/lib/markdown'
import { formatBytes } from '@/shared/lib/format'
import { useSession } from '@/features/auth/session'
import type { Board, BoardPermissionsResponse, FileRef, Module, Submission, Task } from '@/shared/types/api'

const route = useRoute()
const props = defineProps<{ embedded?: boolean }>()
const emit = defineEmits<{ submitted: []; loaded: [task: Task | null] }>()
const { state } = useSession()
const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
const taskUuid = computed(() => String(route.params.taskUuid))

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
let alive = true
const heading = ref<HTMLElement | null>(null)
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
    emit('loaded', loadedTask)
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
    emit('loaded', null)
  } finally {
    if (id === loadId) {
      loading.value = false
      await nextTick()
      if (props.embedded && id === loadId) heading.value?.focus({ preventScroll: true })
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

async function onSubmitted() {
  if (!alive) return
  const id = loadId
  try {
    const fresh = await boardsApi.getTask(boardUuid.value, moduleUuid.value, taskUuid.value)
    if (id !== loadId) return
    task.value = fresh
    emit('loaded', fresh)
    if (fresh.canParticipate && !fresh.preview) await loadHistory(id)
    else submissions.value = []
  } catch (caught) {
    if (id !== loadId) return
    task.value = null
    emit('loaded', null)
    submissions.value = []
    error.value = caught
  }
  if (id === loadId) emit('submitted')
}

watch([boardUuid, moduleUuid, taskUuid], () => void load(), { immediate: true })
</script>

<template>
  <PageContainer>
    <nav class="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-label="Task navigation">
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
      <span v-if="!embedded">{{ task?.title ?? 'Task' }}</span>
      <template v-if="embedded">
        <Button as-child variant="ghost" size="sm" class="hidden min-[1200px]:inline-flex">
          <RouterLink :to="{ path: route.path, query: { ...route.query, view: route.query.view === 'expanded' ? undefined : 'expanded' } }">
            {{ route.query.view === 'expanded' ? 'Show grid' : 'Expand task' }}
          </RouterLink>
        </Button>
        <Button as-child variant="outline" size="sm">
          <RouterLink :to="`/boards/${boardUuid}/modules/${moduleUuid}`">Close task</RouterLink>
        </Button>
      </template>
    </nav>

    <LoadingState v-if="loading" :rows="6" />

    <ErrorAlert v-else-if="error" :error="error" title="Could not load task">
      <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>

    <template v-else-if="task">
      <header class="mb-4 border-b border-border pb-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 ref="heading" data-task-heading tabindex="-1" class="text-2xl font-semibold tracking-tight break-words">{{ task.title }}</h1>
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

      <div :class="embedded || !hasAside ? 'space-y-6' : 'workspace-layout workspace-layout--task'" data-slot="workspace">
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
                <span>
                  <span class="font-medium">{{ file.filename }}</span>
                  <span class="ml-2 text-xs text-muted-foreground">{{ formatBytes(file.size) }}</span>
                </span>
                <Button variant="outline" size="sm" @click="downloadAttachment(file)">Download</Button>
              </li>
            </ul>
          </section>
          <ManualSubmissionForm
            v-if="isParticipant && isManualReview"
            :key="task.uuid"
            :board-uuid="boardUuid"
            :module-uuid="moduleUuid"
            :task="task"
            class="max-w-4xl"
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

      <section v-if="isParticipant" class="mt-8" aria-labelledby="history-heading">
        <h2 id="history-heading" class="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Your submissions
        </h2>
        <SubmissionHistory :submissions="submissions" :loading="historyLoading" @download="downloadOwnFile" />
        <ErrorAlert v-if="historyError" :error="historyError" title="Could not load submission history" class="mt-3" />
      </section>
    </template>
  </PageContainer>
</template>
