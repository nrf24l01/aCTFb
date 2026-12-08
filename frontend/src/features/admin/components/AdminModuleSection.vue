<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { moduleFormatLabel, taskTypeLabel } from '@/features/boards/format'
import TaskAttachmentsPanel from '@/features/admin/components/TaskAttachmentsPanel.vue'
import ADAdminPanel from '@/features/admin/components/ADAdminPanel.vue'
import PentestAdminPanel from '@/features/admin/components/PentestAdminPanel.vue'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule, AdminTask } from '@/shared/types/api'

/**
 * Detail pane for the module selected in the Studio content master-detail.
 *
 * One module, one task table in server order. The row primary action opens the
 * dedicated editor route; publishing, attachments and deletion are explicit,
 * separate actions (deletion lives in a contextual menu, never as a permanent
 * destructive row button). Task authoring itself is not duplicated here.
 */
const props = defineProps<{
  boardUuid: string
  module: AdminModule
  canEditModule: boolean
  canDeleteModule: boolean
  canManageTasks: boolean
}>()

const emit = defineEmits<{
  (event: 'edit-module'): void
  (event: 'delete-module'): void
  (event: 'changed'): void
}>()

const tasks = ref<AdminTask[]>([])
const isTasks = computed(() => props.module.type === 'TASKS')
const isAttackDefense = computed(() => props.module.type === 'ATTACK_DEFENSE')
const isPentest = computed(() => props.module.type === 'PENTEST')
const canCreateNativeTask = computed(() =>
  isTasks.value && props.module.allowedTaskTypes.some((type) => ['FLAG', 'MANUAL', 'INSTANCE'].includes(type)),
)
const loading = ref(true)
const error = ref<unknown>(null)
const actionsTarget = ref<AdminTask | null>(null)
const filesTarget = ref<AdminTask | null>(null)
const deleteTarget = ref<AdminTask | null>(null)
const deleting = ref(false)
const deleteError = ref<unknown>(null)
const visibilityPending = ref<string | null>(null)
const visibilityError = ref<unknown>(null)
const moduleActionsOpen = ref(false)

const newTaskPath = computed(
  () => `/admin/boards/${props.boardUuid}/modules/${props.module.uuid}/tasks/new`,
)
function editTaskPath(task: AdminTask): string {
  return `/admin/boards/${props.boardUuid}/modules/${props.module.uuid}/tasks/${task.uuid}/edit`
}

async function load() {
  loading.value = true
  error.value = null
  try {
    if (!isTasks.value) {
      tasks.value = []
      return
    }
    const page = await boardsApi.listAdminTasks(props.boardUuid, props.module.uuid, { limit: 100 })
    tasks.value = page.items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

async function removeTask() {
  if (!deleteTarget.value) return
  deleting.value = true
  deleteError.value = null
  try {
    await boardsApi.deleteTask(props.boardUuid, props.module.uuid, deleteTarget.value.uuid)
    deleteTarget.value = null
    await load()
    emit('changed')
  } catch (caught) {
    deleteError.value = caught
  } finally {
    deleting.value = false
  }
}

/** Publishing a task is a separate, explicit action from saving the draft. */
async function setVisible(task: AdminTask, visible: boolean) {
  visibilityPending.value = task.uuid
  visibilityError.value = null
  try {
    await boardsApi.updateTask(props.boardUuid, props.module.uuid, task.uuid, { visible })
    await load()
    emit('changed')
  } catch (caught) {
    visibilityError.value = caught
  } finally {
    visibilityPending.value = null
  }
}

function openFiles() {
  filesTarget.value = actionsTarget.value
  actionsTarget.value = null
}

function requestDelete() {
  deleteError.value = null
  deleteTarget.value = actionsTarget.value
  actionsTarget.value = null
}

void load()
</script>

<template>
  <section class="min-w-0 border border-border" :aria-labelledby="`module-${module.uuid}-heading`">
    <div class="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
      <div class="min-w-0">
        <h2 :id="`module-${module.uuid}-heading`" class="font-semibold">{{ module.name }}</h2>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline" class="rounded-none">{{ moduleFormatLabel(module.type, module.allowedTaskTypes) }}</Badge>
          <Badge variant="outline" class="rounded-none">{{ module.enabled ? 'enabled' : 'disabled' }}</Badge>
          <span>order {{ module.order }}</span>
          <span class="min-w-0 break-words">{{ module.description || 'No description' }}</span>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <Button v-if="canManageTasks && canCreateNativeTask" as-child size="sm">
          <RouterLink :to="newTaskPath">New task</RouterLink>
        </Button>
        <Button v-if="canEditModule" variant="outline" size="sm" @click="emit('edit-module')">Edit module</Button>
        <Button
          v-if="canDeleteModule"
          variant="ghost"
          size="sm"
          aria-label="Module actions"
          @click="moduleActionsOpen = true"
        >
          More
        </Button>
      </div>
    </div>

    <ADAdminPanel
      v-if="isAttackDefense"
      :board-uuid="boardUuid"
      :module-uuid="module.uuid"
    />
    <PentestAdminPanel
      v-if="isPentest"
      :board-uuid="boardUuid"
      :module-uuid="module.uuid"
    />

    <div v-if="isTasks" class="px-4 py-4">
      <LoadingState v-if="loading" :rows="2" />
      <ErrorAlert v-else-if="error" :error="error" title="Could not load tasks">
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </ErrorAlert>
      <EmptyState
        v-else-if="tasks.length === 0"
        title="No tasks in this module"
        description="Add a task to this module. Participants only see it once the task and module are available."
      >
        <Button v-if="canManageTasks && canCreateNativeTask" as-child variant="outline" size="sm">
          <RouterLink :to="newTaskPath">New task</RouterLink>
        </Button>
      </EmptyState>
      <template v-else>
        <ErrorAlert v-if="visibilityError" :error="visibilityError" title="Could not change task visibility" class="mb-3" />
        <ErrorAlert v-if="deleteError" :error="deleteError" title="Could not delete task" class="mb-3" />
        <div class="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow class="border-border hover:bg-transparent">
                <TableHead>Title</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Points</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Answers</TableHead>
                <TableHead class="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="task in tasks" :key="task.uuid" class="border-border">
                <TableCell class="min-w-0">
                  <span class="font-medium">{{ task.title }}</span>
                  <span class="block text-xs text-muted-foreground">{{ taskTypeLabel(task.type) }}</span>
                </TableCell>
                <TableCell class="whitespace-normal">{{ task.category }}</TableCell>
                <TableCell>{{ task.points }}</TableCell>
                <TableCell>{{ task.visible ? 'Live' : 'Draft' }}</TableCell>
                <TableCell class="text-xs text-muted-foreground">
                  {{ task.answerConfiguration.configured ? `${task.answerConfiguration.acceptedAnswersCount} configured` : 'Not configured' }}
                </TableCell>
                <TableCell class="text-right">
                  <div class="flex flex-wrap justify-end gap-1">
                    <Button as-child variant="outline" size="sm">
                      <RouterLink :to="editTaskPath(task)" :aria-label="`Edit ${task.title}`">Open</RouterLink>
                    </Button>
                    <Button
                      v-if="canManageTasks"
                      size="sm"
                      :variant="task.visible ? 'outline' : 'default'"
                      :disabled="visibilityPending === task.uuid"
                      @click="setVisible(task, !task.visible)"
                    >
                      {{
                        visibilityPending === task.uuid
                          ? 'Working…'
                          : task.visible
                            ? 'Unpublish'
                            : 'Publish'
                      }}
                    </Button>
                    <Button
                      v-if="canManageTasks"
                      variant="ghost"
                      size="sm"
                      :aria-label="`More actions for ${task.title}`"
                      @click="actionsTarget = task"
                    >
                      More
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </template>
    </div>

    <Dialog :open="Boolean(actionsTarget)" @update:open="(open) => { if (!open) actionsTarget = null }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ actionsTarget?.title }}</DialogTitle>
          <DialogDescription>Task attachments and deletion are separate from editing the task.</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button variant="outline" class="w-full justify-start" @click="openFiles">Attachments…</Button>
          <Button variant="outline" class="w-full justify-start" @click="requestDelete">Delete task…</Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(moduleActionsOpen)" @update:open="(open) => { if (!open) moduleActionsOpen = false }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Module actions</DialogTitle>
          <DialogDescription>Deleting a module is refused while submissions or resources require it.</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button
            variant="outline"
            class="w-full justify-start"
            @click="moduleActionsOpen = false; emit('delete-module')"
          >
            Delete module…
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(filesTarget)" @update:open="(open) => { if (!open) filesTarget = null }">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{{ filesTarget?.title }} attachments</DialogTitle>
        </DialogHeader>
        <TaskAttachmentsPanel
          v-if="filesTarget"
          :board-uuid="boardUuid"
          :module-uuid="module.uuid"
          :task="filesTarget"
          @changed="emit('changed')"
        />
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="Delete task"
      :description="`Delete ${deleteTarget?.title ?? 'this task'}? This cannot be undone. The backend may refuse if submissions or resources retain it.`"
      confirm-label="Delete task"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="removeTask"
    />
  </section>
</template>
