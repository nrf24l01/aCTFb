<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import PluginDetailPanel from '@/features/admin/platform/plugins/PluginDetailPanel.vue'
import PluginInstallPanel from '@/features/admin/platform/plugins/PluginInstallPanel.vue'
import { buildGrantRequest } from '@/features/admin/platform/plugins/grantPayload'
import { accessApi } from '@/features/access/api'
import { pluginsApi } from '@/features/plugins/api'
import { useSession } from '@/features/auth/session'
import type {
  PermissionGrant,
  Plugin,
  PluginEventDelivery,
  PluginValidation,
  UserDirectoryEntry,
} from '@/shared/types/api'

const route = useRoute()
const router = useRouter()
const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)
const items = ref<Plugin[]>([])
const loading = ref(false)
const error = ref<unknown>(null)
const selected = ref<Plugin | null>(null)

const installOpen = ref(false)
const packagePath = ref('')
const validatedPath = ref('')
const validation = ref<PluginValidation | null>(null)
const approvedCapabilities = ref<string[]>([])
const approvedPermissions = ref<string[]>([])
const approveTrustedJS = ref(false)
const installError = ref<unknown>(null)
const installing = ref(false)
const validating = ref(false)

const actionError = ref<unknown>(null)
const busy = ref(false)
const removeOpen = ref(false)
const upgradeOpen = ref(false)
const upgradePath = ref('')
const upgradeTrustedJS = ref(false)

const logs = ref<string[]>([])
const events = ref<PluginEventDelivery[]>([])
const grants = ref<PermissionGrant[]>([])
const revokeTarget = ref<PermissionGrant | null>(null)
const grantForm = reactive({
  userUuid: '',
  userLabel: '',
  permission: '',
  boardUuid: '',
  moduleUuid: '',
  expiresAt: '',
})
const grantError = ref<unknown>(null)
const grantPending = ref(false)

const permissionOptions = computed(() => selected.value?.permissions.map((permission) => permission.id) ?? [])
const canInstall = computed(() => isAdmin.value && error.value === null)

async function load() {
  if (!isAdmin.value) return
  loading.value = true
  error.value = null
  try {
    items.value = (await pluginsApi.list(100, 0)).items
    if (selected.value) {
      selected.value = items.value.find((plugin) => plugin.id === selected.value?.id) ?? null
    }
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

function openInstall() {
  installError.value = null
  validation.value = null
  validatedPath.value = ''
  packagePath.value = ''
  approvedCapabilities.value = []
  approvedPermissions.value = []
  approveTrustedJS.value = false
  installOpen.value = true
}

async function validatePackage() {
  validation.value = null
  validatedPath.value = ''
  installError.value = null
  validating.value = true
  try {
    const path = packagePath.value.trim()
    validation.value = await pluginsApi.validate(path)
    validatedPath.value = validation.value.valid ? path : ''
    approvedCapabilities.value = [...(validation.value.capabilities ?? [])]
    approvedPermissions.value = (validation.value.permissions ?? []).map((permission) => permission.id)
    approveTrustedJS.value = false
    await load()
  } catch (caught) {
    installError.value = caught
  } finally {
    validating.value = false
  }
}

function toggleCapability(value: string) {
  approvedCapabilities.value = approvedCapabilities.value.includes(value)
    ? approvedCapabilities.value.filter((item) => item !== value)
    : [...approvedCapabilities.value, value]
}
function togglePermission(value: string) {
  approvedPermissions.value = approvedPermissions.value.includes(value)
    ? approvedPermissions.value.filter((item) => item !== value)
    : [...approvedPermissions.value, value]
}

async function install() {
  const current = validation.value
  if (!current?.valid || !current.id) {
    installError.value = new Error('Validate the exact package first; install cannot approve capabilities it cannot enumerate.')
    return
  }
  if (packagePath.value.trim() !== validatedPath.value) {
    installError.value = new Error('The package path changed after validation. Validate it again before installing.')
    return
  }
  const allCaps = (current.capabilities ?? []).every((capability) => approvedCapabilities.value.includes(capability))
  const allPerms = (current.permissions ?? []).every((permission) => approvedPermissions.value.includes(permission.id))
  if (!allCaps || !allPerms) {
    installError.value = new Error('Explicitly approve every requested capability and permission.')
    return
  }
  if (current.frontendMode === 'trusted-js' && !approveTrustedJS.value) {
    installError.value = new Error('Approve the trusted-js risk explicitly; it is not an iframe sandbox.')
    return
  }
  installing.value = true
  installError.value = null
  try {
    await pluginsApi.install({
      packagePath: validatedPath.value,
      approveCapabilities: approvedCapabilities.value,
      approvePermissions: approvedPermissions.value,
      ...(current.frontendMode === 'trusted-js' ? { approveTrustedJS: approveTrustedJS.value } : {}),
    })
    installOpen.value = false
    validation.value = null
    validatedPath.value = ''
    packagePath.value = ''
    await load()
  } catch (caught) {
    installError.value = caught
  } finally {
    installing.value = false
  }
}

async function selectPlugin(plugin: Plugin, syncRoute = true) {
  selected.value = plugin
  actionError.value = null
  logs.value = []
  events.value = []
  grants.value = []
  grantError.value = null
  if (syncRoute && route.params.pluginId !== plugin.id) {
    void router.replace({ name: 'admin-plugin-detail', params: { pluginId: plugin.id } })
  }
  try {
    const [logResponse, eventPage, grantPage] = await Promise.all([
      pluginsApi.logs(plugin.id),
      pluginsApi.eventDeliveries(plugin.id, 100, 0),
      pluginsApi.listGrants(plugin.id, 100, 0),
    ])
    logs.value = logResponse.lines
    events.value = eventPage.items
    grants.value = grantPage.items
  } catch (caught) {
    actionError.value = caught
  }
}

async function selectFromRoute(raw: unknown) {
  const id = typeof raw === 'string' ? raw : ''
  if (!id) {
    selected.value = null
    return
  }
  if (selected.value?.id === id) return
  try {
    const plugin = await pluginsApi.get(id)
    await selectPlugin(plugin, false)
  } catch (caught) {
    actionError.value = caught
  }
}

function closeSelection() {
  selected.value = null
  if (route.params.pluginId) void router.replace({ name: 'admin-plugins' })
}

async function enable() {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    selected.value = await pluginsApi.enable(selected.value.id)
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function disable() {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    selected.value = await pluginsApi.disable(selected.value.id)
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function upgrade() {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    selected.value = await pluginsApi.upgrade(selected.value.id, {
      packagePath: upgradePath.value.trim(),
      ...(upgradeTrustedJS.value ? { approveTrustedJS: true } : {}),
    })
    upgradeOpen.value = false
    upgradePath.value = ''
    upgradeTrustedJS.value = false
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    await pluginsApi.remove(selected.value.id)
    removeOpen.value = false
    closeSelection()
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function replay(event: PluginEventDelivery) {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    await pluginsApi.replayEvent(selected.value.id, event.eventId)
    events.value = (await pluginsApi.eventDeliveries(selected.value.id, 100, 0)).items
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function searchUsers(query: string): Promise<UserDirectoryEntry[]> {
  const page = await accessApi.searchUsers(query, 20, 0)
  return page.items
}

async function createGrant() {
  if (!selected.value) return
  grantError.value = null
  const payload = buildGrantRequest(grantForm)
  if (!payload.ok) {
    grantError.value = new Error(payload.message)
    return
  }
  grantPending.value = true
  try {
    await pluginsApi.createGrant(selected.value.id, payload.body)
    grantForm.userUuid = ''
    grantForm.userLabel = ''
    grantForm.permission = ''
    grantForm.boardUuid = ''
    grantForm.moduleUuid = ''
    grantForm.expiresAt = ''
    grants.value = (await pluginsApi.listGrants(selected.value.id, 100, 0)).items
  } catch (caught) {
    grantError.value = caught
  } finally {
    grantPending.value = false
  }
}

async function revokeGrant() {
  const grant = revokeTarget.value
  if (!selected.value || !grant) return
  grantError.value = null
  grantPending.value = true
  try {
    await pluginsApi.revokeGrant(selected.value.id, grant.uuid)
    revokeTarget.value = null
    grants.value = (await pluginsApi.listGrants(selected.value.id, 100, 0)).items
  } catch (caught) {
    grantError.value = caught
  } finally {
    grantPending.value = false
  }
}

watch(() => route.params.pluginId, (id) => { void selectFromRoute(id) }, { immediate: true })
void load()
</script>

<template>
  <PageContainer>
    <PageHeader title="Plugins">
      <template #actions>
        <Button v-if="canInstall" @click="openInstall">Install package</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      title="Administrator access required"
      description="Plugin installation, enablement and grants are global-admin operations."
    />

    <template v-else>
      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        feature="plugins"
        title="Could not load plugins"
        disabled-title="Plugin management is disabled"
      >
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        title="No plugins"
        description="Install a validated package from the operator folder. Installation never enables it."
      />

      <div v-else class="border border-border">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>Plugin</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Health</TableHead>
              <TableHead>Declared access</TableHead>
              <TableHead class="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow
              v-for="plugin in items"
              :key="plugin.id"
              class="border-border align-top"
              :class="selected?.id === plugin.id ? 'bg-muted' : undefined"
            >
              <TableCell class="min-w-0">
                <span class="font-medium">{{ plugin.name }}</span>
                <span class="block break-all font-mono text-xs text-muted-foreground">
                  {{ plugin.id }} · v{{ plugin.version }} · API {{ plugin.apiVersion }}
                </span>
              </TableCell>
              <TableCell><StatusBadge :status="plugin.status" /></TableCell>
              <TableCell class="text-xs">
                <StatusBadge :status="plugin.health.status" />
                <span v-if="plugin.health.message" class="mt-1 block break-words text-muted-foreground">
                  {{ plugin.health.message }}
                </span>
              </TableCell>
              <TableCell class="text-xs">
                {{ plugin.capabilities.length }} capability(ies) · {{ plugin.permissions.length }} permission(s)
              </TableCell>
              <TableCell class="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  :aria-label="`Manage ${plugin.name}`"
                  @click="selectPlugin(plugin)"
                >
                  Manage
                </Button>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <ErrorAlert v-if="actionError && !selected" :error="actionError" title="Could not open plugin" class="mt-4" />

      <PluginDetailPanel
        v-if="selected"
        :plugin="selected"
        :logs="logs"
        :events="events"
        :grants="grants"
        :permission-options="permissionOptions"
        :action-error="actionError"
        :busy="busy"
        :grant-error="grantError"
        :grant-pending="grantPending"
        :grant-form="grantForm"
        :search-users="searchUsers"
        @close="closeSelection"
        @enable="enable"
        @disable="disable"
        @upgrade="upgradeOpen = true"
        @remove="removeOpen = true"
        @replay="replay"
        @revoke="revokeTarget = $event"
        @create-grant="createGrant"
      />
    </template>

    <Dialog v-model:open="installOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Install a local package</DialogTitle>
          <DialogDescription>
            Validation is server-side. Install never enables the plugin and never runs package code in this page.
          </DialogDescription>
        </DialogHeader>
        <PluginInstallPanel
          :package-path="packagePath"
          :busy="validating"
          :installing="installing"
          :error="installError"
          :validation="validation"
          :approved-capabilities="approvedCapabilities"
          :approved-permissions="approvedPermissions"
          :approve-trusted-js="approveTrustedJS"
          @update:package-path="packagePath = $event"
          @update:approve-trusted-js="approveTrustedJS = $event"
          @validate="validatePackage"
          @toggle-capability="toggleCapability"
          @toggle-permission="togglePermission"
          @install="install"
        />
        <DialogFooter>
          <Button type="button" variant="ghost" :disabled="installing" @click="installOpen = false">Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="upgradeOpen">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upgrade {{ selected?.name }}</DialogTitle>
          <DialogDescription>
            Provide a server-side package path. Upgrade validates before running; installation never executes
            package code from this page.
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-3" novalidate @submit.prevent="upgrade">
          <label class="space-y-1">
            <span class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Package path
            </span>
            <Input v-model="upgradePath" placeholder="hello" autocomplete="off" spellcheck="false" />
          </label>
          <label class="flex items-start gap-2 text-xs">
            <Checkbox :model-value="upgradeTrustedJS" @update:model-value="upgradeTrustedJS = $event === true" />
            <span>Approve trusted-js risk for this upgrade (only valid when the new manifest requests it).</span>
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="busy" @click="upgradeOpen = false">Cancel</Button>
            <Button type="submit" :disabled="busy || !upgradePath.trim()">
              {{ busy ? 'Upgrading…' : 'Upgrade' }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      v-model:open="removeOpen"
      title="Remove plugin"
      description="Removal is explicit. Disabling preserves plugin data; the backend governs removal retention. This cannot be undone from the UI."
      confirm-label="Remove plugin"
      destructive
      :pending="busy"
      @confirm="remove"
    />

    <ConfirmDialog
      :open="Boolean(revokeTarget)"
      title="Revoke permission grant"
      :description="`Revoke ${revokeTarget?.permission ?? 'this permission'} for ${revokeTarget?.userUuid ?? 'this user'}? The plugin loses the capability immediately.`"
      confirm-label="Revoke grant"
      destructive
      :pending="grantPending"
      @update:open="(open) => { if (!open) revokeTarget = null }"
      @confirm="revokeGrant"
    />
  </PageContainer>
</template>