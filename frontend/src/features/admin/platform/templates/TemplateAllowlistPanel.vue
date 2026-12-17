<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import type {
  DeploymentTemplateAllowlist,
  DeploymentTemplateVersion,
  IntegrationSummary,
} from '@/shared/types/api'

/**
 * Allowlists bind an exact published version to an exact integration target.
 * Runtime instances and integrations are separate switches; when those routes
 * are not registered this section says so instead of showing an empty form.
 */
const props = defineProps<{
  allowlists: DeploymentTemplateAllowlist[]
  unavailableReason: 'disabled' | 'integrations-disabled' | 'not-routed' | 'forbidden' | null
  versions: DeploymentTemplateVersion[]
  integrationOptions: IntegrationSummary[]
  pending: boolean
  error: unknown
  form: {
    version: string
    kind: 'VM' | 'CONTAINER'
    integration: string
    board: string
    module: string
  }
}>()

const emit = defineEmits<{
  (event: 'create'): void
  (event: 'revoke', allowlist: DeploymentTemplateAllowlist): void
}>()

const unavailableMessage = computed(() => {
  if (props.unavailableReason === 'forbidden') {
    return 'The backend denied allowlist reads for this session. Template authoring still works; only binding is unavailable.'
  }
  if (props.unavailableReason === 'not-routed') {
    return 'This deployment does not register the allowlist endpoints, so runtime instances are not enabled here. Template authoring stays available without binding.'
  }
  if (props.unavailableReason === 'integrations-disabled') {
    return 'Allowlist targets reference integration credentials, and integrations are disabled on this deployment. Template authoring stays available without binding.'
  }
  return 'Allowlists require runtime instances and integrations, which this deployment reports as disabled. Template authoring stays available without binding.'
})
</script>

<template>
  <AdminSection
    title="Allowlists"
    description="Only exact published versions and exact integration targets. Board owners bind from these rows; no raw image or driver options are offered."
  >
    <p v-if="unavailableReason" class="text-sm text-muted-foreground">{{ unavailableMessage }}</p>
    <div v-else class="space-y-3">
      <ErrorAlert v-if="error" :error="error" title="Allowlist action failed" />
      <EmptyState
        v-if="allowlists.length === 0"
        title="No allowlist rows"
        description="Create one to let a board or module bind this template version."
      />
      <ul v-else class="divide-y divide-border">
        <li
          v-for="entry in allowlists"
          :key="entry.uuid"
          class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
        >
          <span class="min-w-0 break-words">
            <code class="font-mono">{{ entry.templateVersionUuid }}</code>
            · {{ entry.targets.map((target) => `${target.kind}:${target.integrationUuid}`).join(', ') }}
            <span v-if="entry.revokedAt" class="ml-1 text-status-error-ink">revoked</span>
          </span>
          <Button
            v-if="!entry.revokedAt"
            variant="ghost"
            size="sm"
            class="text-destructive"
            @click="emit('revoke', entry)"
          >
            Revoke…
          </Button>
        </li>
      </ul>

      <div class="grid gap-3 border-t border-border pt-3 sm:grid-cols-3">
        <FormField label="Version" for-id="allowlist-version">
          <Select :model-value="form.version" @update:model-value="form.version = String($event)">
            <SelectTrigger id="allowlist-version"><SelectValue placeholder="Published version" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="version in versions" :key="version.uuid" :value="version.uuid">
                v{{ version.version }} {{ version.digest.slice(0, 12) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Board UUID" for-id="allowlist-board">
          <Input id="allowlist-board" v-model="form.board" placeholder="Board that may bind this version" />
        </FormField>
        <FormField label="Module UUID (optional)" for-id="allowlist-module">
          <Input id="allowlist-module" v-model="form.module" placeholder="Defaults to the whole board" />
        </FormField>
        <FormField label="Target kind" for-id="allowlist-kind">
          <Select :model-value="form.kind" @update:model-value="form.kind = String($event) === 'VM' ? 'VM' : 'CONTAINER'">
            <SelectTrigger id="allowlist-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="CONTAINER">CONTAINER</SelectItem>
              <SelectItem value="VM">VM</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Integration target" for-id="allowlist-integration">
          <Select :model-value="form.integration" @update:model-value="form.integration = String($event)">
            <SelectTrigger id="allowlist-integration"><SelectValue placeholder="Choose integration" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="integration in integrationOptions" :key="integration.uuid" :value="integration.uuid">
                {{ integration.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <Button :disabled="pending || versions.length === 0" @click="emit('create')">
        {{ pending ? 'Creating…' : 'Create allowlist' }}
      </Button>
    </div>
  </AdminSection>
</template>