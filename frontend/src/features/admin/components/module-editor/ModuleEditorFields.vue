<script setup lang="ts">
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import FormField from '@/components/layout/FormField.vue'
import { MarkdownEditorLazy } from '@/shared/components/MarkdownEditorLazy'
import { moduleFormats, type ModuleEditor } from './useModuleEditorForm'
import type { Audience } from '@/shared/types/api'

/**
 * The module settings fields, shared by the dialog and the full editor page.
 *
 * Both surfaces own only their chrome; every field, ID and validation message
 * is rendered here exactly once so the two presentations cannot diverge.
 */
defineProps<{
  editor: ModuleEditor
  audiences?: Audience[]
}>()
</script>

<template>
  <div class="authoring-layout" data-slot="authoring-layout">
    <div class="authoring-main space-y-4" data-slot="authoring-main">
      <FormField label="Name" for-id="module-name" :error="editor.problems.value.name">
        <Input id="module-name" v-model="editor.form.name" />
      </FormField>

      <div class="space-y-2">
        <p class="text-sm font-medium">Short description</p>
        <p
          v-if="editor.descriptionError.value"
          id="module-description-error"
          role="alert"
          class="text-xs text-status-error-ink"
        >
          {{ editor.descriptionError.value }}
        </p>
        <MarkdownEditorLazy
          id="module-description"
          v-model="editor.form.description"
          label="Module description"
          :max-length="editor.descriptionMaxCharacters"
          :show-length-error="false"
          :invalid="Boolean(editor.descriptionError.value)"
          :described-by="editor.descriptionError.value ? 'module-description-error' : undefined"
        />
      </div>
    </div>

    <div class="authoring-settings space-y-4" data-slot="authoring-settings">
      <FormField v-if="editor.isExtension.value" label="Format" for-id="module-format" hint="Installed plugin format. It cannot be changed here.">
        <p id="module-format" class="border border-border px-2 py-1.5 text-sm text-muted-foreground">
          {{ editor.extensionLabel.value }}
        </p>
      </FormField>
      <FormField v-else label="Format" for-id="module-format" :error="editor.problems.value.window" hint="Immutable after creation.">
        <select
          id="module-format"
          v-model="editor.form.format"
          :disabled="editor.isEdit.value"
          class="h-9 w-full border border-border bg-background px-2 text-sm disabled:opacity-60"
        >
          <option v-for="entry in moduleFormats" :key="entry.key" :value="entry.key">{{ entry.label }}</option>
        </select>
      </FormField>

      <div v-if="editor.isLegacyMixed.value" class="space-y-2 border border-status-attention-border bg-status-attention-surface p-3">
        <p class="text-xs text-status-attention-ink">
          This existing module mixes {{ editor.module.value?.allowedTaskTypes.join(', ') }} tasks. Its data and history are
          unchanged. Choose one task type to resolve it, or leave it as-is. Existing tasks of other types block the change.
        </p>
        <FormField label="Resolve to one task type" for-id="module-legacy-type">
          <select id="module-legacy-type" v-model="editor.form.legacyTaskType" class="h-9 w-full border border-border bg-background px-2 text-sm">
            <option value="">Keep current mixed types</option>
            <option v-for="type in editor.module.value?.allowedTaskTypes ?? []" :key="type" :value="type">{{ type }}</option>
          </select>
        </FormField>
      </div>

      <fieldset class="space-y-2 border border-border p-3">
        <legend class="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Audience</legend>
        <label class="flex min-h-9 items-center gap-2 text-sm">
          <input v-model="editor.form.audienceMode" type="radio" value="EVERYONE" />
          Everyone with board access
        </label>
        <label class="flex min-h-9 items-center gap-2 text-sm">
          <input v-model="editor.form.audienceMode" type="radio" value="SELECTED" />
          Selected board audiences
        </label>
        <div v-if="editor.form.audienceMode === 'SELECTED'" class="space-y-1 border-t border-border pt-2">
          <label v-for="audience in audiences ?? []" :key="audience.uuid" class="flex min-h-9 items-center gap-2 text-sm">
            <Checkbox
              :model-value="editor.form.audienceUuids.includes(audience.uuid)"
              @update:model-value="editor.toggleAudience(audience.uuid)"
            />
            {{ audience.name }}
          </label>
          <p v-if="(audiences ?? []).length === 0" class="text-xs text-muted-foreground">
            This board has no audiences yet. Create one on the board page first.
          </p>
        </div>
      </fieldset>

      <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Schedule</p>
      <div class="grid gap-3">
        <FormField label="Starts at (optional)" for-id="module-starts" hint="Defaults to the board schedule.">
          <Input id="module-starts" v-model="editor.form.startsAt" type="datetime-local" />
        </FormField>
        <FormField label="Ends at (optional)" for-id="module-ends" :error="editor.problems.value.window">
          <Input id="module-ends" v-model="editor.form.endsAt" type="datetime-local" />
        </FormField>
      </div>

      <details class="border border-border p-3">
        <summary class="cursor-pointer text-sm font-medium">Advanced</summary>
        <div class="mt-3 space-y-3">
          <FormField label="Order" for-id="module-order" :error="editor.problems.value.order">
            <Input id="module-order" v-model.number="editor.form.order" type="number" min="0" step="1" />
          </FormField>
          <label class="flex min-h-11 items-center gap-2 text-sm">
            <Checkbox v-model="editor.form.enabled" />
            Enabled
          </label>
          <div v-if="editor.isInstance.value" class="space-y-3 border-t border-border pt-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Instance limits</p>
            <FormField label="Max concurrent per participant" for-id="module-instance-concurrent">
              <Input id="module-instance-concurrent" v-model.number="editor.form.instanceMaxConcurrent" type="number" min="1" max="100" />
            </FormField>
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField label="Default lifetime (hours)" for-id="module-instance-default-ttl">
                <Input id="module-instance-default-ttl" v-model.number="editor.form.instanceDefaultTtlHours" type="number" min="0.02" max="168" step="0.5" />
              </FormField>
              <FormField label="Maximum lifetime (hours)" for-id="module-instance-max-ttl">
                <Input id="module-instance-max-ttl" v-model.number="editor.form.instanceMaxTtlHours" type="number" min="0.02" max="168" step="0.5" />
              </FormField>
            </div>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.instanceResetEnabled" />
              Allow participants to reset
            </label>
            <div class="space-y-3 border-t border-border pt-3">
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="editor.form.instanceExtensionEnabled" />
                Allow participants to extend
              </label>
              <div class="grid gap-3 sm:grid-cols-2">
                <FormField label="Extension step (minutes)" for-id="module-instance-extension-minutes">
                  <Input id="module-instance-extension-minutes" v-model.number="editor.form.instanceExtensionMinutes" type="number" min="1" max="1440" step="1" />
                </FormField>
                <FormField label="Max extensions per participant" for-id="module-instance-extension-count">
                  <Input id="module-instance-extension-count" v-model.number="editor.form.instanceExtensionMaxCount" type="number" min="0" max="100" step="1" />
                </FormField>
              </div>
              <p class="text-xs text-muted-foreground">
                Lifetime starts when the environment is requested; provisioning time counts. Tasks can
                lower these limits but never raise them.
              </p>
            </div>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>
