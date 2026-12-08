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
import ModuleEditorFields from '@/features/admin/components/module-editor/ModuleEditorFields.vue'
import { useModuleEditorForm } from '@/features/admin/components/module-editor/useModuleEditorForm'
import type { AdminModule, Audience } from '@/shared/types/api'

/**
 * Module settings dialog.
 *
 * Kept for entry-point compatibility. The form state, validation and payload
 * live in the shared module editor composable, so this dialog and
 * `AdminModuleEditorPage` cannot diverge.
 */
const props = defineProps<{
  open: boolean
  boardUuid: string
  module?: AdminModule | null
  audiences?: Audience[]
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'saved'): void
}>()

const editor = useModuleEditorForm({
  boardUuid: () => props.boardUuid,
  module: () => props.module ?? null,
  audiences: () => props.audiences ?? [],
})

const {
  discardOpen: discardConfirmOpen,
  reset: resetGuard,
  attemptClose,
  keepEditing,
  discardAndClose,
} = useDiscardGuard({
  snapshot: () => editor.snapshot(),
  close: () => emit('update:open', false),
})

watch(
  () => [props.open, props.module] as const,
  ([open]) => {
    if (!open) return
    editor.reset()
    resetGuard()
  },
  { immediate: true },
)

async function submit() {
  const saved = await editor.submit()
  if (!saved) return
  emit('saved')
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value) => { if (!value) attemptClose() }">
    <DialogContent class="authoring-dialog flex max-h-[90dvh] flex-col rounded-none border-border bg-background max-md:h-dvh max-md:max-h-dvh">
      <DialogHeader>
        <DialogTitle>{{ editor.isEdit.value ? 'Edit module' : 'Create module' }}</DialogTitle>
        <DialogDescription>
          A module has one format. Tasks inside it inherit that format; you do not choose a task type again.
        </DialogDescription>
      </DialogHeader>

      <form class="flex min-h-0 flex-1 flex-col" novalidate @submit.prevent="submit">
        <div class="authoring-body min-h-0 flex-1 overflow-y-auto md:pr-1" data-slot="authoring-scroll">
          <ErrorAlert v-if="editor.error.value" :error="editor.error.value" title="Could not save module" class="mb-3" />

          <ModuleEditorFields :editor="editor" :audiences="audiences" />
        </div>

        <DialogFooter class="mt-4 border-t border-border pt-4">
          <Button type="button" variant="ghost" :disabled="editor.pending.value" @click="attemptClose()">Cancel</Button>
          <Button type="submit" :disabled="editor.pending.value">{{ editor.pending.value ? 'Saving…' : editor.isEdit.value ? 'Save changes' : 'Create module' }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>

  <ConfirmDialog
    :open="discardConfirmOpen"
    title="Discard module changes?"
    description="Your unsaved edits will be lost. This cannot be undone."
    confirm-label="Discard changes"
    destructive
    @update:open="(value) => { if (!value) keepEditing() }"
    @confirm="discardAndClose()"
  />
</template>
