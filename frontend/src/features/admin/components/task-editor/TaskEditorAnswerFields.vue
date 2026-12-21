<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/layout/FormField.vue'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * FLAG accepted answers. The field is write-only: it starts blank, an edit with
 * a blank field keeps the stored answers, and the API never returns them.
 */
const props = defineProps<{ editor: TaskEditor }>()

const { t } = useI18n()

const hint = computed(() => {
  if (!props.editor.isEdit.value) return t('studio.taskEditor.answersHintCreate')
  const configuration = props.editor.task.value?.answerConfiguration
  const configured = configuration?.configured ? configuration.acceptedAnswersCount : 0
  return t('studio.taskEditor.answersHintEdit', { count: configured })
})
</script>

<template>
  <FormField
    v-if="editor.form.type === 'FLAG'"
    :label="t('studio.taskEditor.acceptedAnswers')"
    for-id="task-answers"
    :error="editor.problems.value.answers"
    :hint="hint"
  >
    <Textarea
      id="task-answers"
      v-model="editor.form.acceptedAnswers"
      rows="4"
      autocomplete="off"
      spellcheck="false"
      placeholder="flag{...}"
    />
  </FormField>
</template>
