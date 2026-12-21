<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { XIcon } from '@lucide/vue'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import TaskPage from '@/features/boards/pages/TaskPage.vue'

/**
 * Route-driven task overlay.
 *
 * The dialog is only chrome: the real reader, composer, verdicts and history
 * come from `TaskPage`, so the overlay and the canonical standalone page cannot
 * diverge. Closing is a routing decision owned by the parent: it goes through
 * the module route, where the dirty-draft guard can abort a Back or a close
 * without losing the grid, and only unsaved manual work is ever confirmed.
 */
defineProps<{
  boardUuid: string
  moduleUuid: string
  taskUuid: string
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'submitted'): void
}>()

const { t } = useI18n()
const reader = ref<{ dirty?: boolean; isDirty?: () => boolean } | null>(null)

/**
 * Only unsaved manual work blocks a dismissal; a typed flag never does. The
 * draft itself lives in the reader's form and is never persisted.
 */
const dirty = computed(() => reader.value?.dirty === true || reader.value?.isDirty?.() === true)

function isDirty(): boolean {
  return dirty.value
}

function requestClose() {
  emit('close')
}

defineExpose({ dirty, isDirty, requestClose })
</script>

<template>
  <Dialog :open="true" @update:open="(open) => { if (!open) requestClose() }">
    <!-- Dismissal is handled exactly once, by the dialog root: Reka emits
         `pointerDownOutside`/`escapeKeyDown` first and then `dismiss` ->
         `update:open(false)`. Listening to both would issue two close requests,
         and each one becomes a `router.back()` in the workspace. -->
    <DialogContent
      class="task-dialog"
      :show-close-button="false"
      :aria-describedby="undefined"
    >
      <TaskPage
        ref="reader"
        variant="dialog"
        :task-uuid="taskUuid"
        @submitted="emit('submitted')"
      />

      <!-- The close control belongs to the dialog chrome: it stays available
           while the reader is loading, denied or failed. -->
      <button
        type="button"
        class="task-dialog__close"
        :aria-label="t('challenges.closeTask')"
        @click="requestClose"
      >
        <XIcon aria-hidden="true" class="size-4" />
      </button>
    </DialogContent>
  </Dialog>
</template>

<style>
/*
 * Geometry for the overlay box lives in an UNSCOPED block on purpose.
 *
 * `DialogContent` (shared primitive) has `inheritAttrs: false` and a
 * `<DialogPortal>` (Teleport) root, i.e. a fragment. Vue only stamps the parent
 * scope id on a component's single root element, and the teleported content is
 * not a root element, so `data-v-<id>` is never applied to `[data-slot=
 * "dialog-content"]`. A `scoped` `.task-dialog` rule therefore never matched and
 * the primitive's own `w-full` / `sm:max-w-md` (448px) won.
 *
 * The doubled selector is deliberate: this build emits Tailwind utilities
 * unlayered, so a single `.task-dialog` ties with `.sm\:max-w-md` (same 0-1-0
 * specificity) and the winner would depend on chunk stylesheet order. 0-2-0 wins
 * regardless of order, without `!important` and without touching shared code.
 */
.task-dialog.task-dialog {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: min(760px, calc(100dvw - 2rem));
  max-width: none;
  max-height: min(90dvh, 960px);
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border);
}

/* Phone: full-screen sheet with safe-area padding and one inner scroller. */
@media (max-width: 639px) {
  .task-dialog.task-dialog {
    top: 0;
    left: 0;
    width: 100dvw;
    height: 100dvh;
    max-height: 100dvh;
    transform: none;
    /* Tailwind v4 emits `-translate-x-1/2` as the independent `translate`
       property, which `transform: none` does not reset. Without this the
       full-screen sheet stays shifted half its size off the top-left corner. */
    translate: none;
    border-radius: 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
}
</style>

<style scoped>
/*
 * The close control is rendered by this component itself, so it is a real
 * element of this template and does receive the scope id. Only the box has to
 * escape the scope (see the block above).
 */
.task-dialog__close {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--radius);
  color: var(--muted-foreground);
}

.task-dialog__close:hover {
  background-color: var(--muted);
  color: var(--foreground);
}

.task-dialog__close:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

@media (max-width: 639px) {
  /* Larger touch target and notch-safe placement on a full-screen sheet. */
  .task-dialog__close {
    top: max(0.5rem, env(safe-area-inset-top));
    width: 2.5rem;
    height: 2.5rem;
  }
}
</style>
