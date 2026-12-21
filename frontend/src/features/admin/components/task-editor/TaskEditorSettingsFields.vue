<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import FormField from '@/components/layout/FormField.vue'
import { taskTypeLabel } from '@/features/boards/format'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * Task identity/state fields.
 *
 * `part="identity"` carries the format (read-only unless the module is a legacy
 * mixed module being resolved on create), points and the category;
 * `part="state"` carries participant visibility, which is a separate explicit
 * publish decision from saving the draft. The page splits them across the
 * Content/Settings sections, the dialog keeps both in its settings rail.
 */
withDefaults(
  defineProps<{
    editor: TaskEditor
    part?: 'all' | 'identity' | 'state'
    showCategory?: boolean
  }>(),
  { part: 'all', showCategory: true },
)

const { t } = useI18n()
</script>

<template>
  <template v-if="part !== 'state'">
    <div class="flex flex-wrap items-center gap-2 text-sm">
      <span class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.moduleEditor.format') }}</span>
      <span class="border border-border px-2 py-1">{{ taskTypeLabel(editor.form.type, t) }}</span>
    </div>

    <div v-if="editor.isLegacyChoice.value && !editor.isEdit.value" class="space-y-2 border border-status-attention-border p-3">
      <p class="text-xs text-status-attention-ink">{{ t('studio.taskEditor.mixedTypes') }}</p>
      <select v-model="editor.form.type" class="h-9 w-full border border-border bg-background px-2 text-sm">
        <option v-for="type in editor.availableTypes.value" :key="type" :value="type">{{ taskTypeLabel(type, t) }}</option>
      </select>
    </div>

    <FormField :label="t('studio.points')" for-id="task-points" :error="editor.problems.value.points">
      <Input id="task-points" v-model.number="editor.form.points" type="number" min="0" step="1" />
    </FormField>

    <FormField v-if="showCategory" :label="t('studio.category')" for-id="task-category" :error="editor.problems.value.category">
      <Input id="task-category" v-model="editor.form.category" />
    </FormField>
  </template>

  <label v-if="part !== 'identity'" class="flex min-h-11 items-center gap-2 text-sm">
    <Checkbox v-model="editor.form.visible" />
    {{ t('studio.taskEditor.visibleToParticipants') }}
  </label>
</template>
