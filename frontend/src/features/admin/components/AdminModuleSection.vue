<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { MoreHorizontalIcon, SearchIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { moduleFormatLabel } from '@/features/boards/format'
import { statusLabel } from '@/shared/lib/status'
import TaskAttachmentsPanel from '@/features/admin/components/TaskAttachmentsPanel.vue'
import ADAdminPanel from '@/features/admin/components/ADAdminPanel.vue'
import PentestAdminPanel from '@/features/admin/components/PentestAdminPanel.vue'
import TaskListCompact from '@/features/admin/studio/TaskListCompact.vue'
import TaskListTable from '@/features/admin/studio/TaskListTable.vue'
import { useStudioTaskList } from '@/features/admin/studio/useStudioTaskList'
import {
  studioTaskPublicationFilterLabel,
  type StudioTaskPublicationFilter,
} from '@/features/admin/studio/task-list'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule, AdminTask } from '@/shared/types/api'

/**
 * Content detail pane for the module selected in the Studio master-detail.
 *
 * The module title is the editor link, the row title is the task editor link
 * and every mutation sits behind one row menu: publishing, attachments and
 * deletion are separate, confirmed actions, never optimistic flips. The list
 * reads the real admin task pages and composes search, category and
 * publication filters over them, so a task is never hidden without a visible
 * filter, page or count. Task authoring itself is not duplicated here.
 */
const props = defineProps<{
  boardUuid: string
  module: AdminModule
  canEditModule: boolean
  canDeleteModule: boolean
  canManageTasks: boolean
}>()

const emit = defineEmits<{
  (event: 'delete-module'): void
  (event: 'changed'): void
}>()

const isTasks = computed(() => props.module.type === 'TASKS')
const isAttackDefense = computed(() => props.module.type === 'ATTACK_DEFENSE')
const isPentest = computed(() => props.module.type === 'PENTEST')
const canCreateNativeTask = computed(
  () =>
    isTasks.value &&
    props.module.allowedTaskTypes.some((type) => ['FLAG', 'MANUAL', 'INSTANCE'].includes(type)),
)

const headingId = `module-${props.module.uuid}-heading`
const moduleEditPath = computed(
  () => `/admin/boards/${props.boardUuid}/modules/${props.module.uuid}/edit`,
)
const newTaskPath = computed(
  () => `/admin/boards/${props.boardUuid}/modules/${props.module.uuid}/tasks/new`,
)

const {
  loading: tasksLoading,
  refreshing: tasksRefreshing,
  error: tasksError,
  truncated,
  searchInput,
  filters,
  categories,
  pageItems,
  currentPage,
  pageCount,
  firstRow,
  lastRow,
  total: taskTotal,
  filteredTotal,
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
} = useStudioTaskList({
  boardUuid: props.boardUuid,
  moduleUuid: props.module.uuid,
  enabled: isTasks.value,
})

// The parent normally remounts this pane per module; this keeps the query
// identity honest anyway, so no previous module's rows can survive a switch.
watch(
  () => [props.boardUuid, props.module.uuid] as const,
  ([boardUuid, moduleUuid]) => setScope({ boardUuid, moduleUuid }),
)

const publicationOptions: StudioTaskPublicationFilter[] = ['ALL', 'PUBLISHED', 'DRAFT']
const showTaskType = computed(() => isTasks.value && props.module.allowedTaskTypes.length > 1)
// The header count is the module total, so it is only claimed while no server
// search narrows the set; a filtered set reports its own count in the toolbar.
const taskCountLabel = computed(() => {
  if (tasksLoading.value || filters.value.query !== '') return null
  return taskTotal.value === 1 ? '1 task' : `${taskTotal.value} tasks`
})

const sectionRef = ref<HTMLElement | null>(null)
const headingRef = ref<HTMLElement | null>(null)
const filesTarget = ref<AdminTask | null>(null)
const actionError = ref<unknown>(null)
const actionNotice = ref<string | null>(null)
const actionPending = ref(false)
const pending = ref<{ task: AdminTask; action: 'publish' | 'unpublish' | 'delete' } | null>(null)

const pendingDescription = computed(() => {
  const target = pending.value
  if (!target) return ''
  const title = target.task.title
  switch (target.action) {
    case 'publish':
      return `“${title}” becomes visible to participants as soon as its module is available. Its content and points do not change.`
    case 'unpublish':
      return `“${title}” is hidden from participants. Existing submissions and scores are kept.`
    default:
      return `Delete “${title}”? This cannot be undone. The backend may refuse if submissions or resources retain it.`
  }
})
const pendingConfirmLabel = computed(() => {
  switch (pending.value?.action) {
    case 'publish':
      return 'Publish task'
    case 'unpublish':
      return 'Unpublish task'
    default:
      return 'Delete task'
  }
})

function focusRowMenu(taskUuid: string) {
  const buttons = Array.from(
    sectionRef.value?.querySelectorAll<HTMLElement>(`[data-studio-task-menu="${taskUuid}"]`) ?? [],
  )
  const target = buttons.find((button) => button.offsetParent !== null) ?? buttons[0]
  if (target) target.focus()
  else headingRef.value?.focus()
}

function requestVisibility(task: AdminTask, visible: boolean) {
  actionError.value = null
  actionNotice.value = null
  pending.value = { task, action: visible ? 'publish' : 'unpublish' }
}

function requestDelete(task: AdminTask) {
  actionError.value = null
  actionNotice.value = null
  pending.value = { task, action: 'delete' }
}

function openFiles(task: AdminTask) {
  filesTarget.value = task
}

/** One confirmed, non-replayed mutation; the row comes from the server reply. */
async function runPending() {
  const target = pending.value
  if (!target || actionPending.value) return
  actionPending.value = true
  actionError.value = null
  try {
    if (target.action === 'delete') {
      await boardsApi.deleteTask(props.boardUuid, props.module.uuid, target.task.uuid)
      removeTask(target.task.uuid)
      pending.value = null
      actionNotice.value = `Deleted “${target.task.title}”.`
      emit('changed')
      await nextTick()
      headingRef.value?.focus()
      return
    }
    const updated = await boardsApi.updateTask(props.boardUuid, props.module.uuid, target.task.uuid, {
      visible: target.action === 'publish',
    })
    applyTask(updated)
    pending.value = null
    actionNotice.value = `${updated.visible ? 'Published' : 'Unpublished'} “${updated.title}”.`
    emit('changed')
    await nextTick()
    focusRowMenu(updated.uuid)
  } catch (caught) {
    actionError.value = caught
    pending.value = null
    await nextTick()
    focusRowMenu(target.task.uuid)
  } finally {
    actionPending.value = false
  }
}

async function onAttachmentsChanged() {
  await reload()
  emit('changed')
}
</script>

<template>
  <section
    ref="sectionRef"
    class="min-w-0 border border-border"
    :aria-labelledby="headingId"
  >
    <header class="flex flex-wrap items-start justify-between gap-3 border-b border-border px-3 py-3">
      <div class="min-w-0">
        <h2 :id="headingId" ref="headingRef" tabindex="-1" class="text-lg font-semibold leading-6">
          <RouterLink
            v-if="canEditModule"
            :to="moduleEditPath"
            class="break-words underline decoration-border underline-offset-4 hover:decoration-foreground"
          >
            {{ module.name }}
          </RouterLink>
          <span v-else class="break-words">{{ module.name }}</span>
        </h2>
        <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-4 text-muted-foreground">
          <span>{{ moduleFormatLabel(module.type, module.allowedTaskTypes) }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ statusLabel(module.status) }}</span>
          <template v-if="isTasks && taskCountLabel">
            <span aria-hidden="true">·</span>
            <span>{{ taskCountLabel }}</span>
          </template>
          <template v-if="module.description">
            <span aria-hidden="true">·</span>
            <span class="min-w-0 break-words">{{ module.description }}</span>
          </template>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <Button v-if="canManageTasks && canCreateNativeTask" as-child size="sm">
          <RouterLink :to="newTaskPath">New task</RouterLink>
        </Button>
        <DropdownMenu v-if="canDeleteModule">
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon" class="size-11 shrink-0 md:size-8" aria-label="Module actions">
              <MoreHorizontalIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-56">
            <p class="px-2 py-1.5 text-xs text-muted-foreground">Module settings live on their own page.</p>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" @select="emit('delete-module')">
              Delete module…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>

    <ADAdminPanel v-if="isAttackDefense" :board-uuid="boardUuid" :module-uuid="module.uuid" />
    <PentestAdminPanel v-if="isPentest" :board-uuid="boardUuid" :module-uuid="module.uuid" />

    <template v-if="isTasks">
      <p
        v-if="actionNotice"
        role="status"
        class="border-b border-border px-3 py-2 text-xs text-muted-foreground"
        data-test="studio-action-notice"
      >
        {{ actionNotice }}
      </p>
      <ErrorAlert
        v-if="actionError"
        :error="actionError"
        title="Could not change task"
        class="m-3"
      />

      <div
        v-if="tasksLoading || taskTotal > 0"
        class="flex flex-col gap-2 border-b border-border px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center"
        data-slot="studio-task-toolbar"
      >
        <div class="relative w-full sm:max-w-xs">
          <label for="studio-task-search" class="sr-only">Search tasks in this module</label>
          <SearchIcon
            aria-hidden="true"
            class="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="studio-task-search"
            v-model="searchInput"
            type="search"
            autocomplete="off"
            placeholder="Search tasks"
            class="h-9 pl-8"
          />
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div>
            <label for="studio-task-category" class="sr-only">Category</label>
            <select
              id="studio-task-category"
              :value="filters.category"
              class="h-9 max-w-[12rem] border border-border bg-background px-2 text-sm"
              @change="setCategory(($event.target as HTMLSelectElement).value)"
            >
              <option value="">All categories</option>
              <option v-for="category in categories" :key="category" :value="category">
                {{ category }}
              </option>
            </select>
          </div>
          <div>
            <label for="studio-task-state" class="sr-only">Publication state</label>
            <select
              id="studio-task-state"
              :value="filters.publication"
              class="h-9 border border-border bg-background px-2 text-sm"
              @change="setPublication(($event.target as HTMLSelectElement).value as StudioTaskPublicationFilter)"
            >
              <option v-for="value in publicationOptions" :key="value" :value="value">
                {{ studioTaskPublicationFilterLabel(value) }}
              </option>
            </select>
          </div>
          <Button v-if="hasFilters" variant="ghost" size="sm" @click="clearFilters()">
            Clear filters
          </Button>
          <p
            v-if="hasFilters"
            class="text-xs text-muted-foreground"
            role="status"
            data-test="studio-result-count"
          >
            {{ resultLabel }}
          </p>
          <p v-else-if="tasksRefreshing" class="text-xs text-muted-foreground" role="status">Refreshing…</p>
        </div>
      </div>

      <div v-if="tasksLoading" class="px-4 py-4">
        <LoadingState :rows="6" />
      </div>
      <ErrorAlert
        v-else-if="tasksError && taskTotal === 0"
        :error="tasksError"
        title="Could not load tasks"
        class="m-3"
      >
        <Button variant="ghost" class="mt-2" @click="reload">Retry</Button>
      </ErrorAlert>
      <EmptyState
        v-else-if="taskTotal === 0"
        title="No tasks in this module"
        description="Add a task to this module. Participants only see it once the task and module are available."
        class="m-3"
      >
        <Button v-if="canManageTasks && canCreateNativeTask" as-child variant="outline" size="sm">
          <RouterLink :to="newTaskPath">New task</RouterLink>
        </Button>
      </EmptyState>
      <EmptyState
        v-else-if="filteredTotal === 0"
        title="No tasks match these filters"
        description="Clear the search and filters to see every task in this module."
        class="m-3"
      >
        <Button variant="outline" size="sm" @click="clearFilters()">Clear filters</Button>
      </EmptyState>
      <template v-else>
        <ErrorAlert
          v-if="tasksError"
          :error="tasksError"
          title="Could not refresh tasks"
          class="m-3"
        />
        <p v-if="truncated" class="px-3 pt-3 text-xs text-muted-foreground">
          This module holds more tasks than Studio loads at once. Narrow the search to see the rest.
        </p>
        <TaskListTable
          :tasks="pageItems"
          :board-uuid="boardUuid"
          :module-uuid="module.uuid"
          :can-manage-tasks="canManageTasks"
          :show-type="showTaskType"
          @publish="requestVisibility($event, true)"
          @unpublish="requestVisibility($event, false)"
          @files="openFiles"
          @delete="requestDelete"
        />
        <TaskListCompact
          :tasks="pageItems"
          :board-uuid="boardUuid"
          :module-uuid="module.uuid"
          :can-manage-tasks="canManageTasks"
          @publish="requestVisibility($event, true)"
          @unpublish="requestVisibility($event, false)"
          @files="openFiles"
          @delete="requestDelete"
        />
        <div
          v-if="pageCount > 1"
          class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2"
        >
          <p class="text-xs text-muted-foreground">
            {{ firstRow }}–{{ lastRow }} of {{ filteredTotal }} tasks
          </p>
          <div class="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              :disabled="currentPage <= 1"
              @click="setPage(currentPage - 1)"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              :disabled="currentPage >= pageCount"
              @click="setPage(currentPage + 1)"
            >
              Next
            </Button>
          </div>
        </div>
      </template>
    </template>

    <Dialog :open="Boolean(filesTarget)" @update:open="(open) => { if (!open) filesTarget = null }">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-xl">
        <DialogHeader>
          <DialogTitle class="break-words">{{ filesTarget?.title }} attachments</DialogTitle>
        </DialogHeader>
        <TaskAttachmentsPanel
          v-if="filesTarget"
          :board-uuid="boardUuid"
          :module-uuid="module.uuid"
          :task="filesTarget"
          @changed="onAttachmentsChanged"
        />
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(pending)"
      :title="pendingConfirmLabel"
      :description="pendingDescription"
      :confirm-label="pendingConfirmLabel"
      :destructive="pending?.action === 'delete'"
      :pending="actionPending"
      @update:open="(open) => { if (!open) pending = null }"
      @confirm="runPending"
    />
  </section>
</template>
