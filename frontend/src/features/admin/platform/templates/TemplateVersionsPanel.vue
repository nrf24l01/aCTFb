<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import FormField from '@/components/layout/FormField.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import { formatDateTime } from '@/shared/lib/format'
import type { DeploymentTemplateDiff, DeploymentTemplateVersion } from '@/shared/types/api'

/**
 * Immutable published versions and the read-only diff between two of them.
 * Publication happens in its own confirmed action; nothing here can edit a
 * version after the server has digested it.
 */
defineProps<{
  versions: DeploymentTemplateVersion[]
  fromVersion: string
  toVersion: string
  diff: DeploymentTemplateDiff | null
  busy: boolean
}>()

const emit = defineEmits<{
  (event: 'update:fromVersion', value: string): void
  (event: 'update:toVersion', value: string): void
  (event: 'diff'): void
}>()

function changeTone(change: string): string {
  if (change === 'REMOVED') return 'text-status-error-ink'
  if (change === 'ADDED') return 'text-status-success-ink'
  return 'text-status-attention-ink'
}
</script>

<template>
  <AdminSection
    title="Immutable versions"
    description="Published versions are digested and read-only. The draft stays editable until the next publish."
  >
    <EmptyState
      v-if="versions.length === 0"
      title="No published versions"
      description="Validate the draft, preview the plan, then publish an immutable version."
    />
    <template v-else>
      <ul class="divide-y divide-border">
        <li
          v-for="version in versions"
          :key="version.uuid"
          class="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
        >
          <span class="min-w-0">
            <span class="font-medium">v{{ version.version }}</span>
            <code class="ml-2 break-all font-mono text-xs text-muted-foreground">{{ version.digest }}</code>
          </span>
          <span class="text-xs text-muted-foreground">
            {{ formatDateTime(version.publishedAt) }} · {{ version.publishedBy }}
          </span>
        </li>
      </ul>

      <div v-if="versions.length > 1" class="flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <div class="min-w-32">
          <FormField label="From" for-id="diff-from">
            <Select :model-value="fromVersion" @update:model-value="emit('update:fromVersion', String($event))">
              <SelectTrigger id="diff-from"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="version in versions" :key="version.uuid" :value="String(version.version)">
                  v{{ version.version }}
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <div class="min-w-32">
          <FormField label="To" for-id="diff-to">
            <Select :model-value="toVersion" @update:model-value="emit('update:toVersion', String($event))">
              <SelectTrigger id="diff-to"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="version in versions" :key="version.uuid" :value="String(version.version)">
                  v{{ version.version }}
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <Button variant="outline" :disabled="busy" @click="emit('diff')">Compare</Button>
      </div>

      <div v-if="diff" class="space-y-1 border border-border p-3 text-sm">
        <p class="text-xs text-muted-foreground">v{{ diff.fromVersion }} → v{{ diff.toVersion }}</p>
        <p v-if="diff.changes.length === 0" class="text-xs text-muted-foreground">No changes.</p>
        <p v-for="(change, index) in diff.changes" :key="`${change.kind}-${change.path}-${index}`" class="text-xs">
          <span :class="changeTone(change.change)">{{ change.change }}</span>
          {{ change.kind }} <code class="break-all font-mono">{{ change.path }}</code>
          <span v-if="change.before" class="text-muted-foreground"> · before: {{ change.before }}</span>
          <span v-if="change.after" class="text-muted-foreground"> · after: {{ change.after }}</span>
        </p>
      </div>
    </template>
  </AdminSection>
</template>