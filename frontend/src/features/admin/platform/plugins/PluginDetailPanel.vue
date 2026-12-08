<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import UserPicker from '@/features/access/components/UserPicker.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import { formatDateTime } from '@/shared/lib/format'
import type {
  PermissionGrant,
  Plugin,
  PluginEventDelivery,
  UserDirectoryEntry,
} from '@/shared/types/api'

/**
 * Selected plugin: lifecycle, declared surface, delivery receipts and explicit
 * grants. Enable/disable stay direct; upgrade and removal are consequential and
 * live behind a contextual dialog plus the page's confirmation.
 */
const props = defineProps<{
  plugin: Plugin
  logs: string[]
  events: PluginEventDelivery[]
  grants: PermissionGrant[]
  permissionOptions: string[]
  actionError: unknown
  busy: boolean
  grantError: unknown
  grantPending: boolean
  grantForm: {
    userUuid: string
    userLabel: string
    permission: string
    boardUuid: string
    moduleUuid: string
    expiresAt: string
  }
  searchUsers: (query: string) => Promise<UserDirectoryEntry[]>
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'enable'): void
  (event: 'disable'): void
  (event: 'upgrade'): void
  (event: 'remove'): void
  (event: 'replay', delivery: PluginEventDelivery): void
  (event: 'revoke', grant: PermissionGrant): void
  (event: 'create-grant'): void
}>()

const moreOpen = ref(false)

function selectUser(user: UserDirectoryEntry) {
  props.grantForm.userUuid = user.uuid
  props.grantForm.userLabel = user.username
}

function openUpgrade() {
  moreOpen.value = false
  emit('upgrade')
}

function openRemove() {
  moreOpen.value = false
  emit('remove')
}
</script>

<template>
  <section class="mt-6 space-y-5 border-t border-border pt-5" :aria-labelledby="`plugin-${plugin.id}-heading`">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 :id="`plugin-${plugin.id}-heading`" class="break-words text-lg font-semibold">{{ plugin.name }}</h2>
        <p class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span class="font-mono">{{ plugin.id }}</span>
          <span>v{{ plugin.version }}</span>
          <span>API {{ plugin.apiVersion }}</span>
          <span>{{ plugin.author }}</span>
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <StatusBadge :status="plugin.status" />
          <StatusBadge :status="plugin.health.status" />
          <span v-if="plugin.health.message" class="text-xs text-muted-foreground">{{ plugin.health.message }}</span>
        </div>
      </div>
      <Button variant="ghost" size="sm" @click="emit('close')">Close</Button>
    </div>

    <ErrorAlert v-if="actionError" :error="actionError" title="Plugin action failed" />

    <AdminSection title="Lifecycle">
      <div class="flex flex-wrap items-center gap-2">
        <Button v-if="plugin.status !== 'enabled'" :disabled="busy" @click="emit('enable')">Enable</Button>
        <Button v-else variant="outline" :disabled="busy" @click="emit('disable')">Disable</Button>
        <Button
          variant="ghost"
          size="sm"
          :aria-label="`More actions for ${plugin.name}`"
          @click="moreOpen = true"
        >
          More
        </Button>
        <span class="text-xs text-muted-foreground">
          Installation, enablement and grants are separate decisions.
        </span>
      </div>
    </AdminSection>

    <div class="grid gap-5 md:grid-cols-2">
      <AdminSection title="Declared routes">
        <p v-if="plugin.routes.length === 0" class="text-sm text-muted-foreground">No routes declared.</p>
        <ul v-else class="space-y-1 text-xs">
          <li v-for="route in plugin.routes" :key="`${route.method}:${route.path}`" class="break-words">
            <span class="font-mono">{{ route.method }} {{ route.path }}</span>
            <span class="text-muted-foreground"> · {{ route.scope }} · {{ route.permission }}</span>
          </li>
        </ul>
      </AdminSection>

      <AdminSection title="Logs">
        <pre class="max-h-48 overflow-auto border border-border bg-background p-2 font-mono text-xs">{{ logs.join('\n') || 'No log lines returned.' }}</pre>
      </AdminSection>
    </div>

    <AdminSection title="Event deliveries">
      <p v-if="events.length === 0" class="text-sm text-muted-foreground">No delivery receipts returned.</p>
      <ul v-else class="divide-y divide-border">
        <li
          v-for="event in events"
          :key="event.eventId"
          class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
        >
          <span class="min-w-0 break-words">
            <span class="font-mono">{{ event.eventId }}</span> · {{ event.status }} · attempts
            {{ event.attempts ?? 0 }}
            <span v-if="event.lastError" class="block text-status-error-ink">{{ event.lastError }}</span>
          </span>
          <Button variant="outline" size="sm" :disabled="busy" @click="emit('replay', event)">Replay</Button>
        </li>
      </ul>
    </AdminSection>

    <AdminSection
      title="Permission grants"
      description="Explicit only: no plugin permission or UI page becomes visible, even to admins, until granted."
    >
      <ErrorAlert v-if="grantError" :error="grantError" title="Grant action failed" />
      <p v-if="grants.length === 0" class="text-sm text-muted-foreground">No grants issued.</p>
      <ul v-else class="divide-y divide-border">
        <li
          v-for="grant in grants"
          :key="grant.uuid"
          class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
        >
          <span class="min-w-0 break-words">
            <span class="font-medium">{{ grant.permission }}</span>
            · user <code class="font-mono">{{ grant.userUuid }}</code>
            <span v-if="grant.boardUuid"> · board <code class="font-mono">{{ grant.boardUuid }}</code></span>
            <span v-if="grant.moduleUuid"> · module <code class="font-mono">{{ grant.moduleUuid }}</code></span>
            <span v-if="grant.expiresAt" class="block text-muted-foreground">
              Expires {{ formatDateTime(grant.expiresAt) }}
            </span>
          </span>
          <Button variant="ghost" size="sm" @click="emit('revoke', grant)">Revoke…</Button>
        </li>
      </ul>

      <form class="mt-3 grid gap-3 sm:grid-cols-2" novalidate @submit.prevent="emit('create-grant')">
        <div class="sm:col-span-2">
          <UserPicker
            label="User"
            :search="searchUsers"
            :placeholder="grantPending ? 'Working…' : 'Search by username, email or UUID'"
            @select="selectUser"
          />
          <p v-if="grantForm.userLabel" class="mt-1 text-xs text-muted-foreground">
            Selected: {{ grantForm.userLabel }}
          </p>
        </div>
        <FormField label="Declared permission" for-id="grant-permission">
          <Select v-model="grantForm.permission">
            <SelectTrigger id="grant-permission"><SelectValue placeholder="Choose permission" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="permission in permissionOptions" :key="permission" :value="permission">
                {{ permission }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Expiry (optional)" for-id="grant-expiry">
          <Input id="grant-expiry" v-model="grantForm.expiresAt" type="datetime-local" />
        </FormField>
        <FormField label="Board UUID (if scoped)" for-id="grant-board">
          <Input id="grant-board" v-model="grantForm.boardUuid" autocomplete="off" spellcheck="false" />
        </FormField>
        <FormField label="Module UUID (if scoped)" for-id="grant-module">
          <Input id="grant-module" v-model="grantForm.moduleUuid" autocomplete="off" spellcheck="false" />
        </FormField>
        <div class="sm:col-span-2">
          <Button type="submit" :disabled="grantPending">{{ grantPending ? 'Granting…' : 'Grant permission' }}</Button>
        </div>
      </form>
    </AdminSection>

    <Dialog v-model:open="moreOpen">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ plugin.name }} actions</DialogTitle>
          <DialogDescription>
            Upgrade uses a validated server-side package path. Removal is irreversible from this UI and is
            confirmed separately.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button variant="outline" class="w-full justify-start" @click="openUpgrade">Upgrade plugin…</Button>
          <Button variant="ghost" class="w-full justify-start text-destructive" @click="openRemove">
            Remove plugin…
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <EmptyState
      v-if="plugin.permissions.length === 0 && plugin.capabilities.length === 0"
      title="No declared capabilities"
      description="This plugin requests no platform capabilities or permissions, so there is nothing to grant."
    />
  </section>
</template>