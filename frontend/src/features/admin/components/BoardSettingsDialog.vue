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
import BoardEditorFields from '@/features/admin/components/board-editor/BoardEditorFields.vue'
import { useBoardEditorForm } from '@/features/admin/components/board-editor/useBoardEditorForm'
import type { AdminBoard } from '@/shared/types/api'

/**
 * Board settings dialog.
 *
 * Kept for entry-point compatibility (the global admin board list creates a
 * board from here). The form state, validation and payload live in the shared
 * board editor composable, so this dialog and `AdminBoardEditorPage` cannot
 * diverge.
 */
const props = defineProps<{
  open: boolean
  board?: AdminBoard | null
  canManageAccessGroups?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'saved', board: AdminBoard): void
}>()

const editor = useBoardEditorForm({
  board: () => props.board ?? null,
  canManageAccessGroups: () => props.canManageAccessGroups,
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
  () => [props.open, props.board] as const,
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
  emit('saved', saved)
  emit('update:open', false)
}

async function confirmGateChange() {
  const saved = await editor.confirmPendingSave()
  if (!saved) return
  emit('saved', saved)
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value) => { if (!value) attemptClose() }">
    <DialogContent class="authoring-dialog flex max-h-[90dvh] flex-col rounded-none border-border bg-background max-md:h-dvh max-md:max-h-dvh">
      <DialogHeader>
        <DialogTitle>{{ editor.isEdit.value ? 'Edit board' : 'Create board' }}</DialogTitle>
        <DialogDescription>
          Choose how participants reach the board. The board is saved as a draft; publishing is a separate action.
        </DialogDescription>
      </DialogHeader>

      <form class="flex min-h-0 flex-1 flex-col" novalidate @submit.prevent="submit">
        <div class="authoring-body min-h-0 flex-1 overflow-y-auto md:pr-1" data-slot="authoring-scroll">
          <ErrorAlert v-if="editor.error.value" :error="editor.error.value" title="Could not save board" class="mb-3" />

          <BoardEditorFields :editor="editor" />
        </div>

        <DialogFooter class="mt-4 border-t border-border pt-4">
          <Button type="button" variant="ghost" :disabled="editor.pending.value" @click="attemptClose()">Cancel</Button>
          <Button type="submit" :disabled="editor.pending.value">
            {{ editor.pending.value ? 'Saving…' : editor.isEdit.value ? 'Save changes' : 'Create board' }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>

  <ConfirmDialog
    :open="editor.gateChangeConfirmOpen.value"
    title="Change board access?"
    description="This board currently uses access groups. Switching away from Selected audiences replaces that group gate: non-members holding the join code, or anyone for Public, would be able to join. This cannot be undone by cancelling later."
    confirm-label="Change access"
    destructive
    :pending="editor.pending.value"
    @update:open="(value) => { if (!value) editor.gateChangeConfirmOpen.value = false }"
    @confirm="confirmGateChange"
  />
  <ConfirmDialog
    :open="discardConfirmOpen"
    title="Discard board changes?"
    description="Your unsaved edits will be lost. This cannot be undone."
    confirm-label="Discard changes"
    destructive
    @update:open="(value) => { if (!value) keepEditing() }"
    @confirm="discardAndClose()"
  />
</template>
