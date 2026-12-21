<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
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

const { t } = useI18n()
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
      <Button variant="ghost" size="sm" @click="emit('close')">{{ t('common.close') }}</Button>
    </div>

    <ErrorAlert v-if="actionError" :error="actionError" :title="t('admin.pluginDetail.actionFailed')" />

    <AdminSection :title="t('navigation.lifecycle')">
      <div class="flex flex-wrap items-center gap-2">
        <Button v-if="plugin.status !== 'enabled'" :disabled="busy" @click="emit('enable')">{{ t('admin.pluginDetail.enable') }}</Button>
        <Button v-else variant="outline" :disabled="busy" @click="emit('disable')">{{ t('admin.pluginDetail.disable') }}</Button>
        <Button
          variant="ghost"
          size="sm"
          :aria-label="t('admin.groupsPage.moreFor', { name: plugin.name })"
          @click="moreOpen = true"
        >
          {{ t('admin.more') }}
        </Button>
        <span class="text-xs text-muted-foreground">
          {{ t('admin.pluginDetail.decisionsNote') }}
        </span>
      </div>
    </AdminSection>

    <div class="grid gap-5 md:grid-cols-2">
      <AdminSection :title="t('admin.pluginDetail.declaredRoutes')">
        <p v-if="plugin.routes.length === 0" class="text-sm text-muted-foreground">{{ t('admin.pluginDetail.noRoutes') }}</p>
        <ul v-else class="space-y-1 text-xs">
          <li v-for="route in plugin.routes" :key="`${route.method}:${route.path}`" class="break-words">
            <span class="font-mono">{{ route.method }} {{ route.path }}</span>
            <span class="text-muted-foreground"> · {{ route.scope }} · {{ route.permission }}</span>
          </li>
        </ul>
      </AdminSection>

      <AdminSection :title="t('admin.pluginDetail.logs')">
        <pre class="max-h-48 overflow-auto border border-border bg-background p-2 font-mono text-xs">{{ logs.join('\n') || t('admin.pluginDetail.noLogLines') }}</pre>
      </AdminSection>
    </div>

    <AdminSection :title="t('admin.pluginDetail.eventDeliveries')">
      <p v-if="events.length === 0" class="text-sm text-muted-foreground">{{ t('admin.pluginDetail.noDeliveries') }}</p>
      <ul v-else class="divide-y divide-border">
        <li
          v-for="event in events"
          :key="event.eventId"
          class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
        >
          <span class="min-w-0 break-words">
            <span class="font-mono">{{ event.eventId }}</span> · {{ event.status }} · {{ t('admin.pluginDetail.attempts', { count: event.attempts ?? 0 }) }}
            <span v-if="event.lastError" class="block text-status-error-ink">{{ event.lastError }}</span>
          </span>
          <Button variant="outline" size="sm" :disabled="busy" @click="emit('replay', event)">{{ t('admin.pluginDetail.replay') }}</Button>
        </li>
      </ul>
    </AdminSection>

    <AdminSection
      :title="t('admin.pluginDetail.grants')"
      :description="t('admin.pluginDetail.grantsBody')"
    >
      <ErrorAlert v-if="grantError" :error="grantError" :title="t('admin.pluginDetail.grantFailed')" />
      <p v-if="grants.length === 0" class="text-sm text-muted-foreground">{{ t('admin.pluginDetail.noGrants') }}</p>
      <ul v-else class="divide-y divide-border">
        <li
          v-for="grant in grants"
          :key="grant.uuid"
          class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
        >
          <span class="min-w-0 break-words">
            <span class="font-medium">{{ grant.permission }}</span>
            · {{ t('admin.pluginDetail.user') }} <code class="font-mono">{{ grant.userUuid }}</code>
            <span v-if="grant.boardUuid"> · {{ t('admin.pluginDetail.board') }} <code class="font-mono">{{ grant.boardUuid }}</code></span>
            <span v-if="grant.moduleUuid"> · {{ t('admin.pluginDetail.module') }} <code class="font-mono">{{ grant.moduleUuid }}</code></span>
            <span v-if="grant.expiresAt" class="block text-muted-foreground">
              {{ t('admin.pluginDetail.expiresAt', { date: formatDateTime(grant.expiresAt) }) }}
            </span>
          </span>
          <Button variant="ghost" size="sm" @click="emit('revoke', grant)">{{ t('admin.pluginDetail.revokeAction') }}</Button>
        </li>
      </ul>

      <form class="mt-3 grid gap-3 sm:grid-cols-2" novalidate @submit.prevent="emit('create-grant')">
        <div class="sm:col-span-2">
          <UserPicker
            :label="t('boards.grant.userLabel')"
            :search="searchUsers"
            :placeholder="grantPending ? t('common.working') : t('admin.picker.userPlaceholder')"
            @select="selectUser"
          />
          <p v-if="grantForm.userLabel" class="mt-1 text-xs text-muted-foreground">
            {{ t('boards.grant.selected', { name: grantForm.userLabel }) }}
          </p>
        </div>
        <FormField :label="t('admin.pluginDetail.declaredPermission')" for-id="grant-permission">
          <Select v-model="grantForm.permission">
            <SelectTrigger id="grant-permission"><SelectValue :placeholder="t('admin.pluginDetail.choosePermission')" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="permission in permissionOptions" :key="permission" :value="permission">
                {{ permission }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField :label="t('boards.grant.expiryLabel')" for-id="grant-expiry">
          <Input id="grant-expiry" v-model="grantForm.expiresAt" type="datetime-local" />
        </FormField>
        <FormField :label="t('admin.pluginDetail.boardUuidLabel')" for-id="grant-board">
          <Input id="grant-board" v-model="grantForm.boardUuid" autocomplete="off" spellcheck="false" />
        </FormField>
        <FormField :label="t('admin.pluginDetail.moduleUuidLabel')" for-id="grant-module">
          <Input id="grant-module" v-model="grantForm.moduleUuid" autocomplete="off" spellcheck="false" />
        </FormField>
        <div class="sm:col-span-2">
          <Button type="submit" :disabled="grantPending">{{ grantPending ? t('admin.pluginDetail.granting') : t('admin.pluginDetail.grantPermission') }}</Button>
        </div>
      </form>
    </AdminSection>

    <Dialog v-model:open="moreOpen">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ t('admin.pluginDetail.actionsTitle', { name: plugin.name }) }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.pluginDetail.actionsBody') }}
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button variant="outline" class="w-full justify-start" @click="openUpgrade">{{ t('admin.pluginDetail.upgradeAction') }}</Button>
          <Button variant="ghost" class="w-full justify-start text-destructive" @click="openRemove">
            {{ t('admin.pluginDetail.removeAction') }}
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <EmptyState
      v-if="plugin.permissions.length === 0 && plugin.capabilities.length === 0"
      :title="t('admin.pluginDetail.noCapabilitiesTitle')"
      :description="t('admin.pluginDetail.noCapabilitiesBody')"
    />
  </section>
</template>