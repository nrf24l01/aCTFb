<script setup lang="ts">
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
</script>

<template>
  <template v-if="editor.needsInstance.value">
    <template v-if="part !== 'lifetime'">
      <template v-if="editor.isEdit.value">
        <p class="text-xs text-muted-foreground">
          The instance template binding is immutable after creation. Secret values are never shown; leaving them blank keeps them.
        </p>
      </template>
      <template v-else>
        <ErrorAlert v-if="editor.templatesError.value" :error="editor.templatesError.value" title="Could not load approved templates">
          <Button type="button" variant="ghost" class="mt-2" @click="editor.loadApprovedTemplates">Retry</Button>
        </ErrorAlert>
        <p v-else-if="editor.templatesLoading.value" class="text-xs text-muted-foreground">Loading approved templates…</p>
        <div v-else-if="editor.approvedTemplates.value.length === 0" class="space-y-2 text-sm">
          <p class="text-muted-foreground">No approved template version is available for this module.</p>
          <Button as-child variant="outline" size="sm">
            <RouterLink to="/admin/templates">Open deployment templates</RouterLink>
          </Button>
        </div>
        <template v-else>
          <FormField label="Approved template" for-id="task-instance-approved">
            <select
              id="task-instance-approved"
              :value="`${editor.form.deploymentTemplateUuid}:${editor.form.templateVersion}`"
              class="h-9 w-full border border-border bg-background px-2 text-sm"
              @change="editor.selectApprovedTemplate(($event.target as HTMLSelectElement).value)"
            >
              <option value="">Choose an approved version</option>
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
              This template's allowlist declares a parameter restriction that is not supported yet, so the task
              cannot bind. Ask an operator to clear <code>parametersPolicy</code> on the allowlist: template
              parameters are validated from the published manifest instead.
            </p>
          </div>
          <div v-else-if="editor.parameterFields.value.length > 0" class="space-y-3 border-t border-border pt-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Template parameters</p>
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
                <option value="">Choose…</option>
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
                {{ field.defaultValue === 'true' ? 'Enabled' : 'Toggle' }}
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
              <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Secret parameters</p>
              <FormField
                v-for="field in editor.parameterFields.value.filter((entry) => entry.secret)"
                :key="field.key"
                :label="field.label + (field.required ? ' *' : '')"
                :for-id="`secret-${field.key}`"
                hint="Write-only. Never displayed again."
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
            This template declares no parameters, so the task binds with its defaults.
          </p>
        </template>
      </template>
    </template>

    <template v-if="part !== 'binding'">
      <p v-if="editor.problems.value.instance" class="text-xs text-status-error-ink">{{ editor.problems.value.instance }}</p>
      <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Lifetime</p>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Lifetime policy">
        <Button
          type="button"
          size="sm"
          :variant="editor.form.lifetimeMode === 'INHERIT' ? 'default' : 'outline'"
          @click="editor.form.lifetimeMode = 'INHERIT'"
        >
          Inherit module defaults
        </Button>
        <Button
          type="button"
          size="sm"
          :variant="editor.form.lifetimeMode === 'CUSTOM' ? 'default' : 'outline'"
          @click="editor.form.lifetimeMode = 'CUSTOM'"
        >
          Custom
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">{{ editor.inheritedSummary.value }}</p>
      <p class="text-xs text-muted-foreground">
        Lifetime begins when the environment is requested; startup time is included.
      </p>

      <template v-if="editor.form.lifetimeMode === 'CUSTOM'">
        <FormField label="Initial lifetime" for-id="task-lifetime-initial">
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
              aria-label="Lifetime unit"
              @change="editor.setLifetimeUnit(($event.target as HTMLSelectElement).value as 'minutes' | 'hours')"
            >
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
            </select>
          </div>
        </FormField>

        <details class="border border-border">
          <summary class="cursor-pointer px-3 py-2 text-sm font-medium">Advanced</summary>
          <div class="space-y-3 border-t border-border p-3">
            <FormField label="Maximum total lifetime" for-id="task-lifetime-max">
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
              Allow student extensions
            </label>
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField label="One extension step" for-id="task-extension-step">
                <Input
                  id="task-extension-step"
                  v-model.number="editor.form.extendStep"
                  type="number"
                  min="1"
                  step="1"
                  :disabled="!editor.form.extendEnabled"
                />
              </FormField>
              <FormField label="Max extensions" for-id="task-extension-count">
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
              Participants extend by the step you set; they never choose a duration. The maximum total
              lifetime is a hard cap measured from the request time.
            </p>
          </div>
        </details>
      </template>
    </template>
  </template>
</template>
