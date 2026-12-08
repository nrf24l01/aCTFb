<script setup lang="ts">
import { computed } from 'vue'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import FormField from '@/components/layout/FormField.vue'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * Submission policy. FLAG tasks keep the backend default TEXT/AUTOMATIC policy
 * and never send text bounds, so the whole block is hidden for them.
 *
 * `part` lets the page split text and file constraints into the Submission and
 * Files sections while the dialog keeps one fieldset; the values and the
 * validation message stay single-sourced here.
 */
const props = withDefaults(
  defineProps<{
    editor: TaskEditor
    part?: 'all' | 'text' | 'files'
  }>(),
  { part: 'all' },
)

const showText = computed(() => props.part !== 'files' && props.editor.form.choice !== 'FILES')
const showFiles = computed(() => props.part !== 'text' && props.editor.form.choice !== 'TEXT')
</script>

<template>
  <template v-if="editor.form.type !== 'FLAG'">
    <FormField
      v-if="part === 'all' || part === 'text'"
      label="What participants submit"
      for-id="task-choice"
    >
      <select id="task-choice" v-model="editor.form.choice" class="h-9 w-full border border-border bg-background px-2 text-sm">
        <option value="TEXT">Text answer</option>
        <option value="FILES">Files</option>
        <option value="BOTH">Text and files</option>
        <option value="EITHER">Text or files</option>
      </select>
    </FormField>

    <template v-if="showText">
      <label class="flex min-h-11 items-center gap-2 text-sm">
        <Checkbox v-model="editor.form.textRequired" />
        Text is required
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <FormField label="Minimum characters" for-id="task-text-min">
          <Input id="task-text-min" v-model.number="editor.form.textMinLength" type="number" min="0" max="1000000" />
        </FormField>
        <FormField label="Maximum characters" for-id="task-text-max">
          <Input id="task-text-max" v-model.number="editor.form.textMaxLength" type="number" min="1" max="1000000" />
        </FormField>
      </div>
    </template>

    <template v-if="showFiles">
      <label class="flex min-h-11 items-center gap-2 text-sm">
        <Checkbox v-model="editor.form.filesRequired" />
        Files are required
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <FormField label="Minimum files" for-id="task-files-min">
          <Input id="task-files-min" v-model.number="editor.form.filesMinCount" type="number" min="0" max="100" />
        </FormField>
        <FormField label="Maximum files" for-id="task-files-max">
          <Input id="task-files-max" v-model.number="editor.form.filesMaxCount" type="number" min="1" max="100" />
        </FormField>
        <FormField label="Max size (MiB)" for-id="task-files-size">
          <Input id="task-files-size" v-model.number="editor.form.filesMaxSizeMiB" type="number" min="1" max="1024" />
        </FormField>
      </div>
      <FormField label="Allowed content types" for-id="task-files-types" hint="Comma-separated MIME types.">
        <Input id="task-files-types" v-model="editor.form.filesAllowedContentTypes" />
      </FormField>
    </template>

    <p v-if="editor.problems.value.policy" class="text-xs text-status-error-ink">
      {{ editor.problems.value.policy }}
    </p>
  </template>
</template>
