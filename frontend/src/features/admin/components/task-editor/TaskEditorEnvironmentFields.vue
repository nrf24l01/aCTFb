---
name: environment
description: The Environment switch keeps answer evaluation independent from runtime provisioning.
---

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Checkbox } from '@/components/ui/checkbox'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * Answer and Environment are separate decisions (brief §1): a FLAG or MANUAL
 * challenge may require a runtime without changing how the answer is checked.
 * INSTANCE tasks always carry an environment, so the switch is not shown for
 * them; EXTENSION tasks never do.
 */
const props = defineProps<{ editor: TaskEditor }>()
const editor = props.editor
const { t } = useI18n()
</script>

<template>
  <section class="space-y-3 rounded-md border border-border p-4">
    <div class="flex items-start gap-3">
      <Checkbox
        id="task-environment-enabled"
        :model-value="editor.form.environmentEnabled"
        @update:model-value="(value) => (editor.form.environmentEnabled = value === true)"
      />
      <div class="space-y-1">
        <label for="task-environment-enabled" class="text-sm font-medium">{{ t('studio.environment') }}</label>
        <p class="text-xs text-muted-foreground">
          {{ t('studio.environmentHint') }}
        </p>
      </div>
    </div>
    <p v-if="editor.form.environmentEnabled" class="text-xs text-muted-foreground">
      {{ t('studio.environmentRuntimeHint') }}
    </p>
  </section>
</template>
