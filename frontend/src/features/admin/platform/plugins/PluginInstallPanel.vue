<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import type { PluginValidation } from '@/shared/types/api'

/**
 * Server-side package validation and explicit approval.
 *
 * The browser never uploads or executes a package; it names an operator folder
 * the backend validates. Install is separate from enable and requires every
 * declared capability and permission to be approved here.
 */
const props = defineProps<{
  packagePath: string
  busy: boolean
  installing: boolean
  error: unknown
  validation: PluginValidation | null
  approvedCapabilities: string[]
  approvedPermissions: string[]
  approveTrustedJs: boolean
}>()

const emit = defineEmits<{
  (event: 'update:packagePath', value: string): void
  (event: 'update:approveTrustedJs', value: boolean): void
  (event: 'validate'): void
  (event: 'toggle-capability', value: string): void
  (event: 'toggle-permission', value: string): void
  (event: 'install'): void
}>()
</script>

<template>
  <div class="space-y-4">
    <p class="text-xs text-muted-foreground">
      Server-side package path relative to <code class="font-mono">ACTFB_PLUGINS_DIR/incoming</code>. Installation
      validates first and leaves the plugin disabled; enabling is a separate explicit action. Nothing from the
      package runs in this page.
    </p>

    <div class="flex flex-wrap items-end gap-2">
      <label class="min-w-0 flex-1 space-y-1">
        <span class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Package path
        </span>
        <Input
          :model-value="props.packagePath"
          placeholder="hello"
          autocomplete="off"
          spellcheck="false"
          @update:model-value="emit('update:packagePath', String($event))"
        />
      </label>
      <Button variant="outline" :disabled="busy || !props.packagePath.trim()" @click="emit('validate')">
        Validate
      </Button>
    </div>

    <ErrorAlert v-if="error" :error="error" title="Package validation or install failed" />

    <template v-if="validation">
      <div>
        <p class="text-sm font-medium">
          Validation: {{ validation.valid ? 'valid' : 'invalid' }}
        </p>
        <p v-if="validation.findings.length === 0" class="text-xs text-muted-foreground">No findings.</p>
        <ul v-else class="mt-2 space-y-1">
          <li
            v-for="(finding, index) in validation.findings"
            :key="`${finding.code}-${index}`"
            class="border-l-2 pl-3 text-xs"
            :class="finding.severity === 'error' ? 'border-status-error-border' : 'border-status-attention-border'"
          >
            <span class="uppercase text-muted-foreground">{{ finding.severity }}</span>
            · <code class="font-mono">{{ finding.code }}</code>
            · <span class="break-all font-mono text-muted-foreground">{{ finding.path }}</span>
            — {{ finding.message }}
          </li>
        </ul>
      </div>

      <div v-if="validation.valid && validation.id" class="space-y-3 border border-status-attention-border p-3">
        <div>
          <p class="text-sm font-semibold">{{ validation.name || validation.id }} {{ validation.version }}</p>
          <p class="text-xs text-status-attention-ink">
            Installing third-party code is a trust decision. Installation alone does not enable the plugin.
          </p>
        </div>

        <div
          v-if="(validation.capabilities?.length ?? 0) > 0 || (validation.permissions?.length ?? 0) > 0"
          class="grid gap-3 sm:grid-cols-2"
        >
          <div v-if="(validation.capabilities?.length ?? 0) > 0">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Capabilities</p>
            <label
              v-for="capability in validation.capabilities ?? []"
              :key="capability"
              class="flex min-h-9 items-center gap-2 text-sm"
            >
              <Checkbox
                :model-value="approvedCapabilities.includes(capability)"
                @update:model-value="emit('toggle-capability', capability)"
              />
              {{ capability }}
            </label>
          </div>
          <div v-if="(validation.permissions?.length ?? 0) > 0">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Permissions</p>
            <label
              v-for="permission in validation.permissions ?? []"
              :key="permission.id"
              class="flex min-h-9 items-center gap-2 text-sm"
            >
              <Checkbox
                :model-value="approvedPermissions.includes(permission.id)"
                @update:model-value="emit('toggle-permission', permission.id)"
              />
              <span class="min-w-0">{{ permission.id }} <span class="text-muted-foreground">({{ permission.scope }})</span></span>
            </label>
          </div>
        </div>
        <p v-else class="text-xs text-muted-foreground">This package requests no capabilities or permissions.</p>

        <div v-if="(validation.dependencies?.length ?? 0) > 0">
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Dependencies</p>
          <p v-for="dependency in validation.dependencies ?? []" :key="dependency.id" class="text-xs">
            {{ dependency.id }} {{ dependency.version }}
          </p>
        </div>

        <label
          v-if="validation.frontendMode === 'trusted-js'"
          class="flex items-start gap-2 border border-status-error-border p-3 text-xs text-status-error-ink"
        >
          <Checkbox
            :model-value="approveTrustedJs"
            @update:model-value="emit('update:approveTrustedJs', $event === true)"
          />
          <span>
            This package requests trusted-js. It is not a sandbox; it runs with platform-origin capabilities. I
            explicitly accept that risk for this installation.
          </span>
        </label>

        <Button variant="destructive" :disabled="installing" @click="emit('install')">
          {{ installing ? 'Installing…' : 'Install without enabling' }}
        </Button>
      </div>
      <p v-else-if="validation.valid" class="text-xs text-status-attention-ink">
        The backend returned no manifest approval metadata, so install stays blocked instead of auto-approving an
        unknown capability set.
      </p>
    </template>

    <p class="text-xs text-muted-foreground">
      Capability approvals apply to the validated path only; changing the path requires validating again.
    </p>
  </div>
</template>