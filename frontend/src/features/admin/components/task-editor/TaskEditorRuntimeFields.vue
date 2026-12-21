<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import type { TaskEditor } from './useTaskEditorForm'

/**
 * INSTANCE runtime settings.
 *
 * `binding` is the approved deployment-template version and its parameters,
 * which the server freezes after creation; `lifetime` is the TTL/extension
 * override, which stays editable and inherits the persisted module policy when
 * not overridden. Rendered whenever the task needs an environment: INSTANCE always,
 * FLAG/MANUAL when the Environment switch is on.
 */
withDefaults(
  defineProps<{
    editor: TaskEditor
    part?: 'all' | 'binding' | 'lifetime'
  }>(),
  { part: 'all' },
)

const { t } = useI18n()
</script>

<template>
  <template v-if="editor.needsInstance.value">
    <template v-if="part !== 'lifetime'">
      <template v-if="editor.isEdit.value">
        <p class="text-xs text-muted-foreground">
          {{ t('studio.runtime.bindingImmutable') }}
        </p>
      </template>
      <template v-else>
        <ErrorAlert v-if="editor.templatesError.value" :error="editor.templatesError.value" :title="t('studio.runtime.loadTemplatesFailed')">
          <Button type="button" variant="ghost" class="mt-2" @click="editor.loadApprovedTemplates">{{ t('common.retry') }}</Button>
        </ErrorAlert>
        <p v-else-if="editor.templatesLoading.value" class="text-xs text-muted-foreground">{{ t('studio.runtime.templatesLoading') }}</p>
        <div v-else-if="editor.approvedTemplates.value.length === 0" class="space-y-2 text-sm">
          <p class="text-muted-foreground">{{ t('studio.runtime.noApprovedTemplate') }}</p>
          <Button as-child variant="outline" size="sm">
            <RouterLink to="/admin/templates">{{ t('studio.runtime.openTemplates') }}</RouterLink>
          </Button>
        </div>
        <template v-else>
          <FormField :label="t('studio.runtime.approvedTemplate')" for-id="task-instance-approved">
            <select
              id="task-instance-approved"
              :value="`${editor.form.deploymentTemplateUuid}:${editor.form.templateVersion}`"
              class="h-9 w-full border border-border bg-background px-2 text-sm"
              @change="editor.selectApprovedTemplate(($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('admin.pentest.chooseVersion') }}</option>
              <option
                v-for="template in editor.approvedTemplates.value"
                :key="`${template.templateUuid}:${template.version}`"
                :value="`${template.templateUuid}:${template.version}`"
              >
                {{ template.name }} v{{ template.version }} ({{ template.slug }})
              </option>
            </select>
          </FormField>

          <div v-if="editor.unsupportedPolicy.value" class="space-y-2 border border-status-attention-border p-3">
            <p class="text-xs text-status-attention-ink">
              {{ t('studio.runtime.policyLead') }} <code>parametersPolicy</code> {{ t('studio.runtime.policyTail') }}
            </p>
          </div>
          <div v-else-if="editor.parameterFields.value.length > 0" class="space-y-3 border-t border-border pt-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.runtime.templateParameters') }}</p>
            <FormField
              v-for="field in editor.parameterFields.value.filter((entry) => !entry.secret)"
              :key="field.key"
              :label="field.label + (field.required ? ' *' : '')"
              :for-id="`param-${field.key}`"
            >
              <select
                v-if="field.type === 'select'"
                :id="`param-${field.key}`"
                v-model="editor.form.parameters[field.key]"
                class="h-9 w-full border border-border bg-background px-2 text-sm"
              >
                <option value="">{{ t('studio.runtime.choose') }}</option>
                <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
              </select>
              <label v-else-if="field.type === 'boolean'" class="flex min-h-9 items-center gap-2 text-sm">
                <input
                  :id="`param-${field.key}`"
                  v-model="editor.form.parameters[field.key]"
                  type="checkbox"
                  true-value="true"
                  false-value="false"
                />
                {{ field.defaultValue === 'true' ? t('studio.moduleEditor.enabled') : t('studio.runtime.toggle') }}
              </label>
              <Textarea
                v-else-if="field.type === 'textarea'"
                :id="`param-${field.key}`"
                v-model="editor.form.parameters[field.key]"
                rows="3"
              />
              <Input
                v-else
                :id="`param-${field.key}`"
                v-model="editor.form.parameters[field.key]"
                :type="field.type === 'number' ? 'number' : 'text'"
              />
            </FormField>

            <template v-if="editor.parameterFields.value.some((entry) => entry.secret)">
              <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.runtime.secretParameters') }}</p>
              <FormField
                v-for="field in editor.parameterFields.value.filter((entry) => entry.secret)"
                :key="field.key"
                :label="field.label + (field.required ? ' *' : '')"
                :for-id="`secret-${field.key}`"
                :hint="t('studio.runtime.secretHint')"
              >
                <Input
                  :id="`secret-${field.key}`"
                  v-model="editor.form.secretParameters[field.key]"
                  type="password"
                  autocomplete="new-password"
                  spellcheck="false"
                />
              </FormField>
            </template>
          </div>
          <p v-else-if="editor.templateHasNoParameters.value" class="text-xs text-muted-foreground">
            {{ t('studio.runtime.noParameters') }}
          </p>
        </template>
      </template>
    </template>

    <template v-if="part !== 'binding'">
      <p v-if="editor.problems.value.instance" class="text-xs text-status-error-ink">{{ editor.problems.value.instance }}</p>
      <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.lifetime') }}</p>
      <div class="flex flex-wrap gap-2" role="group" :aria-label="t('studio.runtime.lifetimePolicy')">
        <Button
          type="button"
          size="sm"
          :variant="editor.form.lifetimeMode === 'INHERIT' ? 'default' : 'outline'"
          @click="editor.form.lifetimeMode = 'INHERIT'"
        >
          {{ t('studio.runtime.inheritDefaults') }}
        </Button>
        <Button
          type="button"
          size="sm"
          :variant="editor.form.lifetimeMode === 'CUSTOM' ? 'default' : 'outline'"
          @click="editor.form.lifetimeMode = 'CUSTOM'"
        >
          {{ t('studio.runtime.custom') }}
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">{{ editor.inheritedSummary.value }}</p>
      <p class="text-xs text-muted-foreground">
        {{ t('studio.runtime.lifetimeNote') }}
      </p>

      <template v-if="editor.form.lifetimeMode === 'CUSTOM'">
        <FormField :label="t('studio.runtime.initialLifetime')" for-id="task-lifetime-initial">
          <div class="flex gap-2">
            <Input
              id="task-lifetime-initial"
              v-model.number="editor.form.lifetimeInitial"
              type="number"
              min="1"
              step="1"
            />
            <select
              :value="editor.form.lifetimeUnit"
              class="h-9 border border-border bg-background px-2 text-sm"
              :aria-label="t('studio.runtime.lifetimeUnit')"
              @change="editor.setLifetimeUnit(($event.target as HTMLSelectElement).value as 'minutes' | 'hours')"
            >
              <option value="minutes">{{ t('studio.runtime.minutes') }}</option>
              <option value="hours">{{ t('studio.runtime.hours') }}</option>
            </select>
          </div>
        </FormField>

        <details class="border border-border">
          <summary class="cursor-pointer px-3 py-2 text-sm font-medium">{{ t('studio.boardEditor.advanced') }}</summary>
          <div class="space-y-3 border-t border-border p-3">
            <FormField :label="t('studio.runtime.maxTotalLifetime')" for-id="task-lifetime-max">
              <Input
                id="task-lifetime-max"
                v-model.number="editor.form.lifetimeMaxTotal"
                type="number"
                min="1"
                step="1"
              />
            </FormField>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.extendEnabled" />
              {{ t('studio.runtime.allowExtensions') }}
            </label>
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField :label="t('studio.runtime.extensionStep')" for-id="task-extension-step">
                <Input
                  id="task-extension-step"
                  v-model.number="editor.form.extendStep"
                  type="number"
                  min="1"
                  step="1"
                  :disabled="!editor.form.extendEnabled"
                />
              </FormField>
              <FormField :label="t('studio.runtime.maxExtensions')" for-id="task-extension-count">
                <Input
                  id="task-extension-count"
                  v-model.number="editor.form.extendMaxCount"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  :disabled="!editor.form.extendEnabled"
                />
              </FormField>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ t('studio.runtime.extensionsNote') }}
            </p>
          </div>
        </details>
      </template>
    </template>
  </template>
</template>
