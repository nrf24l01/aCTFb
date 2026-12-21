<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Input } from '@/components/ui/input'
import FormField from '@/components/layout/FormField.vue'
import { MarkdownEditorLazy } from '@/shared/components/MarkdownEditorLazy'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * Title and description. The description keeps the one shared Markdown editor
 * (Visual/Source over a single Markdown string), and the live over-limit message
 * stays owned by the form so it is never hidden behind an editor mode.
 */
defineProps<{
  editor: TaskEditor
  /** The dialog keeps its legacy "Content" group label above the editor. */
  showHeading?: boolean
  /** The page places the category in the Content section. */
  showCategory?: boolean
}>()

const { t } = useI18n()
</script>

<template>
  <FormField :label="t('studio.title')" for-id="task-title" :error="editor.problems.value.title">
    <Input id="task-title" v-model="editor.form.title" />
  </FormField>

  <FormField
    v-if="showCategory"
    :label="t('studio.category')"
    for-id="task-category"
    :error="editor.problems.value.category"
  >
    <Input id="task-category" v-model="editor.form.category" />
  </FormField>

  <div class="space-y-2">
    <p v-if="showHeading" class="text-sm font-medium">{{ t('studio.content') }}</p>
    <p
      v-if="editor.descriptionError.value"
      id="task-description-error"
      role="alert"
      class="text-xs text-status-error-ink"
    >
      {{ editor.descriptionError.value }}
    </p>
    <MarkdownEditorLazy
      id="task-description"
      v-model="editor.form.description"
      :label="t('studio.taskEditor.descriptionLabel')"
      :max-length="editor.descriptionMaxCharacters"
      :show-length-error="false"
      :invalid="Boolean(editor.descriptionError.value)"
      :described-by="editor.descriptionError.value ? 'task-description-error' : undefined"
    />
    <p
      v-if="editor.descriptionPlaceholderHint.value"
      data-slot="description-placeholder-warning"
      class="text-xs text-status-warning-ink"
      role="status"
    >
      {{ editor.descriptionPlaceholderHint.value }}
    </p>
    <p class="text-xs text-muted-foreground">{{ t('studio.attachmentsHint') }}</p>
  </div>
</template>
