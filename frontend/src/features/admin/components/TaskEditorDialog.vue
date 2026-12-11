<script setup lang="ts">
import { watch } from 'vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { useDiscardGuard } from '@/features/admin/useDiscardGuard'
import { taskTypeLabel } from '@/features/boards/format'
import { useTaskEditorForm } from '@/features/admin/components/task-editor/useTaskEditorForm'
import TaskEditorContentFields from '@/features/admin/components/task-editor/TaskEditorContentFields.vue'
import TaskEditorSettingsFields from '@/features/admin/components/task-editor/TaskEditorSettingsFields.vue'
import TaskEditorSubmissionFields from '@/features/admin/components/task-editor/TaskEditorSubmissionFields.vue'
import TaskEditorAnswerFields from '@/features/admin/components/task-editor/TaskEditorAnswerFields.vue'
import TaskEditorRuntimeFields from '@/features/admin/components/task-editor/TaskEditorRuntimeFields.vue'
import type {
  AdminTask,
  TaskInstanceModuleSettings,
  TaskType,
} from '@/shared/types/api'

/**
 * Legacy task editor dialog, kept for entry-point compatibility.
 *
 * The form state, validation and payload builders are the shared ones from
 * `task-editor/useTaskEditorForm`, which the dedicated editor page uses too. The
 * dialog only provides its own two-column presentation: content and the
 * instance binding in the main column, identity/state/submission/lifetime in
 * the settings rail.
 */
const props = defineProps<{
  open: boolean
  boardUuid: string
  moduleUuid: string
  task?: AdminTask | null
  allowedTaskTypes?: TaskType[]
  /** Persisted module policy, used to show the real inherited values. */
  instanceSettings?: TaskInstanceModuleSettings | null
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'saved'): void
}>()

const editor = useTaskEditorForm({
  boardUuid: () => props.boardUuid,
  moduleUuid: () => props.moduleUuid,
  task: () => props.task ?? null,
  allowedTaskTypes: () => props.allowedTaskTypes,
  instanceSettings: () => props.instanceSettings,
})

const {
  discardOpen: discardConfirmOpen,
  reset: resetGuard,
  attemptClose,
  keepEditing,
  discardAndClose,
} = useDiscardGuard({
  // Secrets are part of the dirty check so a typed secret is never lost
  // silently. The snapshot is in memory only and never persisted.
  snapshot: () => editor.snapshot(),
  close: () => {
    editor.deactivate()
    emit('update:open', false)
  },
})

watch(
  () => [props.open, props.task] as const,
  ([open]) => {
    if (!open) {
      editor.deactivate()
      return
    }
    editor.reset()
    resetGuard()
  },
  { immediate: true },
)

async function save(replacementConfirmed = false) {
  const saved = await editor.submit(replacementConfirmed)
  if (!saved) return
  emit('saved')
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value) => { if (!value) attemptClose() }">
    <DialogContent class="authoring-dialog authoring-dialog--wide flex max-h-[92dvh] flex-col rounded-none border-border bg-background max-md:h-dvh max-md:max-h-dvh">
      <DialogHeader>
        <DialogTitle>{{ editor.isEdit.value ? 'Edit task' : 'Create task' }}</DialogTitle>
        <DialogDescription>
          The task format comes from the module. {{ taskTypeLabel(editor.form.type) }} tasks appear as a draft until you publish them.
        </DialogDescription>
      </DialogHeader>

      <form class="flex min-h-0 flex-1 flex-col" novalidate @submit.prevent="save()">
        <div class="authoring-body min-h-0 flex-1 overflow-y-auto md:pr-1" data-slot="authoring-scroll">
          <ErrorAlert v-if="editor.error.value" :error="editor.error.value" title="Could not save task" class="mb-3" />

          <div class="authoring-layout" data-slot="authoring-layout">
            <div class="authoring-main space-y-4" data-slot="authoring-main">
              <TaskEditorContentFields :editor="editor" show-heading />

              <div v-if="editor.form.type === 'INSTANCE'" class="space-y-3 border border-border p-3">
                <TaskEditorRuntimeFields :editor="editor" part="binding" />
              </div>
            </div>

            <div class="authoring-settings space-y-4" data-slot="authoring-settings">
              <TaskEditorSettingsFields :editor="editor" part="identity" />
              <TaskEditorAnswerFields :editor="editor" />

              <fieldset v-if="editor.form.type !== 'FLAG'" class="space-y-3 border border-border p-3">
                <legend class="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Submission</legend>
                <TaskEditorSubmissionFields :editor="editor" />
              </fieldset>

              <TaskEditorSettingsFields :editor="editor" part="state" />

              <div v-if="editor.form.type === 'INSTANCE'" class="space-y-3 border border-border p-3">
                <TaskEditorRuntimeFields :editor="editor" part="lifetime" />
              </div>
            </div>
          </div>
        </div>

        <DialogFooter class="mt-4 border-t border-border pt-4">
          <Button type="button" variant="ghost" :disabled="editor.pending.value" @click="attemptClose()">Cancel</Button>
          <Button type="submit" :disabled="editor.pending.value">
            {{ editor.pending.value ? 'Saving…' : editor.isEdit.value ? 'Save changes' : 'Save draft' }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>

  <ConfirmDialog
    :open="editor.replacementConfirmOpen.value"
    title="Replace accepted answers?"
    description="This replaces all configured accepted answers for this task."
    confirm-label="Replace answers"
    destructive
    :pending="editor.pending.value"
    @update:open="(open) => { editor.replacementConfirmOpen.value = open }"
    @confirm="save(true)"
  />
  <ConfirmDialog
    :open="discardConfirmOpen"
    title="Discard task changes?"
    description="Your unsaved edits, including any typed answers or secrets, will be lost. This cannot be undone."
    confirm-label="Discard changes"
    destructive
    @update:open="(value) => { if (!value) keepEditing() }"
    @confirm="discardAndClose()"
  />
</template>
