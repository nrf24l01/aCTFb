<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import { integrationsApi } from '@/features/integrations/api'
import { useSession } from '@/features/auth/session'
import { errorMessage, errorReference } from '@/shared/api/errors'
import { parseJsonObject } from '@/shared/lib/json'
import type { IntegrationCreateRequest, IntegrationSummary } from '@/shared/types/api'

const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const items = ref<IntegrationSummary[]>([])
const loading = ref(false)
const error = ref<unknown>(null)
const dialogOpen = ref(false)
const editTarget = ref<IntegrationSummary | null>(null)
const pending = ref(false)
const formError = ref<unknown>(null)
const actionsTarget = ref<IntegrationSummary | null>(null)
const deleteTarget = ref<IntegrationSummary | null>(null)
const deleting = ref(false)
const actionError = ref<unknown>(null)

const testResults = ref<Record<string, { ok: boolean; message?: string }>>({})
const testErrors = ref<Record<string, unknown>>({})
const testingUuid = ref<string | null>(null)

const form = reactive({
  type: 'GITHUB',
  kind: '' as '' | 'VM' | 'CONTAINER',
  driver: '' as '' | 'proxmox' | 'kubevirt' | 'docker' | 'podman' | 'kubernetes',
  name: '',
  baseUrl: '',
  credentials: '',
  settings: '{}',
  publicTcpHost: '',
  publicPortFrom: '',
  publicPortTo: '',
  httpBaseDomain: '',
  forceHttps: true,
})

const needsDriver = computed(() => form.type === 'CONTAINER')
const isCompute = computed(() => ['PROXMOX', 'KUBEVIRT', 'CONTAINER', 'DOCKER', 'PODMAN', 'KUBERNETES'].includes(form.type))
const isGit = computed(() => ['GITLAB', 'GITHUB', 'GITEA'].includes(form.type))

/**
 * `IntegrationSummary` returns neither the stored settings nor the stored
 * publication policy, so the edit form cannot prefill them. The backend
 * *replaces* both columns with whatever the PATCH carries, so sending the blank
 * defaults would silently erase a configured provider policy. Keep a baseline of
 * the untouched inputs and send each block only when it actually changed.
 */
const settingsBaseline = ref('{}')
const policyBaseline = ref('')
function policySnapshot(): string {
  return JSON.stringify([
    form.publicTcpHost,
    form.publicPortFrom,
    form.publicPortTo,
    form.httpBaseDomain,
    form.forceHttps,
  ])
}
const settingsChanged = computed(() => !editTarget.value || form.settings !== settingsBaseline.value)
const policyChanged = computed(() => !editTarget.value || policySnapshot() !== policyBaseline.value)

function defaultKind(): '' | 'VM' | 'CONTAINER' {
  if (form.type === 'PROXMOX' || form.type === 'KUBEVIRT' || form.type === 'VM') return 'VM'
  if (['CONTAINER', 'DOCKER', 'PODMAN', 'KUBERNETES'].includes(form.type)) return 'CONTAINER'
  return ''
}
function defaultDriver(): '' | 'proxmox' | 'kubevirt' | 'docker' | 'podman' | 'kubernetes' {
  if (form.type === 'PROXMOX') return 'proxmox'
  if (form.type === 'KUBEVIRT') return 'kubevirt'
  if (form.type === 'DOCKER') return 'docker'
  if (form.type === 'PODMAN') return 'podman'
  if (form.type === 'KUBERNETES') return 'kubernetes'
  return ''
}

function syncType() {
  form.kind = defaultKind()
  form.driver = defaultDriver()
}

async function load() {
  if (!isAdmin.value) return
  loading.value = true
  error.value = null
  try {
    items.value = (await integrationsApi.list(100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editTarget.value = null
  Object.assign(form, {
    type: 'GITHUB',
    kind: '',
    driver: '',
    name: '',
    baseUrl: '',
    credentials: '',
    settings: '{}',
    publicTcpHost: '',
    publicPortFrom: '',
    publicPortTo: '',
    httpBaseDomain: '',
    forceHttps: true,
  })
  formError.value = null
  settingsBaseline.value = form.settings
  policyBaseline.value = policySnapshot()
  dialogOpen.value = true
}

function openEdit(integration: IntegrationSummary) {
  actionsTarget.value = null
  editTarget.value = integration
  Object.assign(form, {
    type: integration.type,
    kind: integration.kind ?? '',
    driver: integration.driver ?? '',
    name: integration.name,
    baseUrl: integration.baseUrl ?? '',
    credentials: '',
    settings: '{}',
    publicTcpHost: '',
    publicPortFrom: '',
    publicPortTo: '',
    httpBaseDomain: '',
    forceHttps: true,
  })
  formError.value = null
  // The stored values are not returned, so the blank form is the baseline: an
  // untouched edit must not send either block.
  settingsBaseline.value = form.settings
  policyBaseline.value = policySnapshot()
  dialogOpen.value = true
}

/** Never keep a typed secret in component state after the dialog closes. */
function closeDialog() {
  dialogOpen.value = false
  form.credentials = ''
}

function credentialsObject(): Record<string, string> {
  const result: Record<string, string> = {}
  for (const line of form.credentials.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) throw new Error('Credentials must be one key=value per line.')
    result[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
  }
  return result
}

async function save() {
  formError.value = null
  if (!form.name.trim()) {
    formError.value = new Error('Enter a name.')
    return
  }
  if (needsDriver.value && !form.driver) {
    formError.value = new Error('CONTAINER integrations require a driver (docker, podman or kubernetes).')
    return
  }
  const settings = parseJsonObject(form.settings)
  if (settings === null) {
    formError.value = new Error('Settings must be a JSON object.')
    return
  }
  let credentials: Record<string, string>
  try {
    credentials = credentialsObject()
  } catch (caught) {
    formError.value = caught
    return
  }
  const body: IntegrationCreateRequest = {
    type: form.type,
    kind: isGit.value ? null : form.kind || null,
    driver: isGit.value ? null : form.driver || null,
    name: form.name.trim(),
    ...(form.baseUrl.trim() ? { baseUrl: form.baseUrl.trim() } : {}),
    ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
    ...(settingsChanged.value ? { settings } : {}),
    ...(isCompute.value && policyChanged.value
      ? {
          instancePublicationPolicy: {
            ...(form.publicTcpHost ? { publicTcpHost: form.publicTcpHost } : {}),
            ...(form.publicPortFrom ? { publicPortFrom: Number(form.publicPortFrom) } : {}),
            ...(form.publicPortTo ? { publicPortTo: Number(form.publicPortTo) } : {}),
            ...(form.httpBaseDomain ? { httpBaseDomain: form.httpBaseDomain } : {}),
            forceHttps: form.forceHttps,
          },
        }
      : {}),
  }
  pending.value = true
  try {
    if (editTarget.value) {
      const { type: _type, ...patch } = body
      await integrationsApi.update(editTarget.value.uuid, patch)
    } else {
      await integrationsApi.create(body)
    }
    form.credentials = ''
    dialogOpen.value = false
    // A provider test belongs to the configuration that was tested; saving a
    // changed integration must not keep showing the previous success.
    testResults.value = {}
    testErrors.value = {}
    await load()
  } catch (caught) {
    formError.value = caught
  } finally {
    pending.value = false
  }
}

async function testConnection(integration: IntegrationSummary) {
  actionsTarget.value = null
  testingUuid.value = integration.uuid
  delete testErrors.value[integration.uuid]
  delete testResults.value[integration.uuid]
  try {
    testResults.value[integration.uuid] = await integrationsApi.test(integration.uuid)
  } catch (caught) {
    testErrors.value[integration.uuid] = caught
  } finally {
    testingUuid.value = null
  }
}

function requestDelete() {
  deleteTarget.value = actionsTarget.value
  actionsTarget.value = null
}

async function remove() {
  if (!deleteTarget.value) return
  deleting.value = true
  actionError.value = null
  try {
    await integrationsApi.remove(deleteTarget.value.uuid)
    deleteTarget.value = null
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    deleting.value = false
  }
}

function providerSummary(integration: IntegrationSummary): string {
  const parts = [integration.type]
  if (integration.kind) parts.push(`kind ${integration.kind}`)
  if (integration.driver) parts.push(`driver ${integration.driver}`)
  return parts.join(' · ')
}

function testTrace(uuid: string): string | null {
  return testErrors.value[uuid] ? errorReference(testErrors.value[uuid]) : null
}

void load()
</script>

<template>
  <PageContainer>
    <PageHeader title="Integrations">
      <template #actions>
        <Button v-if="isAdmin" @click="openCreate">New integration</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      title="Administrator access required"
      description="Integrations are global-admin managed. Credentials are write-only and never returned by the API."
    />

    <template v-else>
      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        feature="integrations"
        title="Could not load integrations"
        disabled-title="Integrations are disabled"
      >
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        title="No integrations"
        description="Create a Git or compute provider. External health is only shown from a real backend test, never inferred."
      />
      <div v-else class="border border-border">
        <ErrorAlert v-if="actionError" :error="actionError" title="Could not delete integration" class="mb-3" />
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>Provider</TableHead>
              <TableHead>Mapping</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Credentials</TableHead>
              <TableHead class="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="integration in items" :key="integration.uuid" class="border-border align-top">
              <TableCell class="min-w-0">
                <span class="font-medium">{{ integration.name }}</span>
                <span class="block break-words text-xs text-muted-foreground">
                  {{ integration.baseUrl || 'No base URL configured' }}
                </span>
              </TableCell>
              <TableCell class="whitespace-normal text-xs text-muted-foreground">
                {{ providerSummary(integration) }}
              </TableCell>
              <TableCell class="text-xs">
                <StatusBadge :status="integration.status" />
                <span v-if="testingUuid === integration.uuid" class="mt-1 block text-muted-foreground">Testing…</span>
                <span v-else-if="testResults[integration.uuid]" class="mt-1 block">
                  Test: {{ testResults[integration.uuid]?.ok ? 'OK' : 'Failed' }}
                  <span v-if="testResults[integration.uuid]?.message" class="text-muted-foreground">
                    — {{ testResults[integration.uuid]?.message }}
                  </span>
                </span>
                <span v-else-if="testErrors[integration.uuid]" class="mt-1 block text-status-error-ink">
                  Test failed: {{ errorMessage(testErrors[integration.uuid]) }}
                  <span v-if="testTrace(integration.uuid)" class="block text-muted-foreground">
                    Reference: {{ testTrace(integration.uuid) }}
                  </span>
                </span>
                <span v-else class="mt-1 block text-muted-foreground">Not tested from this session</span>
              </TableCell>
              <TableCell class="text-xs">
                {{ integration.credentialsConfigured ? 'Configured (hidden)' : 'None' }}
              </TableCell>
              <TableCell class="text-right">
                <div class="flex flex-wrap justify-end gap-1">
                  <Button variant="outline" size="sm" :aria-label="`Edit ${integration.name}`" @click="openEdit(integration)">Edit</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    :aria-label="`More actions for ${integration.name}`"
                    @click="actionsTarget = integration"
                  >
                    More
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <p v-if="items.length > 0" class="mt-2 text-xs text-muted-foreground">
        Provider health comes from the server summary. The test action calls the backend provider check and never
        simulates a connection.
      </p>
    </template>

    <Dialog :open="Boolean(actionsTarget)" @update:open="(open) => { if (!open) actionsTarget = null }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ actionsTarget?.name }}</DialogTitle>
          <DialogDescription>Connection tests are explicit. Deletion is refused while templates or instances use
            the integration.</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button
            v-if="actionsTarget"
            variant="outline"
            class="w-full justify-start"
            :disabled="testingUuid === actionsTarget.uuid"
            @click="testConnection(actionsTarget)"
          >
            {{ testingUuid === actionsTarget.uuid ? 'Testing…' : 'Test connection' }}
          </Button>
          <Button variant="ghost" class="w-full justify-start text-destructive" @click="requestDelete">
            Delete integration…
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="dialogOpen" @update:open="(open) => { if (!open) form.credentials = '' }">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{{ editTarget ? 'Edit integration' : 'New integration' }}</DialogTitle>
          <DialogDescription>
            Credentials are write-only: leave the field blank to keep existing values. The field is cleared after
            save and is never placed in Web Storage.
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-5" novalidate @submit.prevent="save">
          <ErrorAlert v-if="formError" :error="formError" title="Could not save integration" />

          <AdminSection title="Provider">
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField label="Type" for-id="integration-type">
                <Select v-model="form.type" :disabled="Boolean(editTarget)" @update:model-value="syncType">
                  <SelectTrigger id="integration-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="GITHUB">GITHUB</SelectItem>
                    <SelectItem value="GITLAB">GITLAB</SelectItem>
                    <SelectItem value="GITEA">GITEA</SelectItem>
                    <SelectItem value="PROXMOX">PROXMOX</SelectItem>
                    <SelectItem value="KUBEVIRT">KUBEVIRT</SelectItem>
                    <SelectItem value="CONTAINER">CONTAINER</SelectItem>
                    <SelectItem value="DOCKER">DOCKER</SelectItem>
                    <SelectItem value="PODMAN">PODMAN</SelectItem>
                    <SelectItem value="KUBERNETES">KUBERNETES</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Name" for-id="integration-name">
                <Input id="integration-name" v-model="form.name" />
              </FormField>
            </div>
            <FormField
              label="Base URL"
              for-id="integration-base-url"
              hint="Admin-configured provider URL; never a per-request client URL."
            >
              <Input id="integration-base-url" v-model="form.baseUrl" />
            </FormField>
          </AdminSection>

          <AdminSection
            v-if="!isGit"
            title="Runtime mapping"
            description="Node kind and provider driver are independent: a CONTAINER can run on Docker, Podman or Kubernetes."
          >
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField label="Kind" for-id="integration-kind" hint="VM and CONTAINER cannot mix in one template.">
                <Select v-model="form.kind">
                  <SelectTrigger id="integration-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="VM">VM</SelectItem>
                    <SelectItem value="CONTAINER">CONTAINER</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Driver" for-id="integration-driver" hint="Separate from kind; no provider options are
                invented.">
                <Select v-model="form.driver">
                  <SelectTrigger id="integration-driver"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="proxmox">proxmox</SelectItem>
                    <SelectItem value="kubevirt">kubevirt</SelectItem>
                    <SelectItem value="docker">docker</SelectItem>
                    <SelectItem value="podman">podman</SelectItem>
                    <SelectItem value="kubernetes">kubernetes</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            </div>
          </AdminSection>

          <AdminSection title="Credentials and settings" description="One key=value per line. Values are never
            displayed again.">
            <div class="space-y-3">
              <FormField
                label="Credentials (write-only)"
                for-id="integration-credentials"
                :hint="editTarget
                  ? 'Blank keeps the stored credentials. A non-blank map replaces every stored key, so re-enter all of them.'
                  : 'Stored sealed; never returned by the API.'"
              >
                <Textarea
                  id="integration-credentials"
                  v-model="form.credentials"
                  rows="3"
                  autocomplete="off"
                  spellcheck="false"
                />
              </FormField>
              <FormField label="Settings JSON" for-id="integration-settings" hint="A JSON object; provider-specific
                options stay bounded by the backend.">
                <Textarea id="integration-settings" v-model="form.settings" rows="3" spellcheck="false" />
              </FormField>
              <p v-if="editTarget" class="text-sm text-muted-foreground" data-slot="settings-retained">
                {{ settingsChanged
                  ? 'Saving replaces the stored settings with this JSON object.'
                  : 'Stored settings are kept as they are. Edit the JSON to replace them.' }}
              </p>
            </div>
          </AdminSection>

          <AdminSection
            v-if="isCompute"
            title="Instance publication policy"
            :description="editTarget?.publicationPolicyConfigured
              ? 'A publication policy is configured. It is kept unless you enter new values here.'
              : 'Applied to runtime instances created through this integration.'"
          >
            <div class="space-y-3">
              <p v-if="editTarget" class="text-sm text-muted-foreground" data-slot="policy-retained">
                {{ policyChanged
                  ? 'Saving replaces the stored publication policy with these values.'
                  : 'The stored publication policy is kept as it is.' }}
              </p>
              <div class="grid gap-3 sm:grid-cols-2">
                <FormField label="Public TCP host" for-id="integration-public-host">
                  <Input id="integration-public-host" v-model="form.publicTcpHost" />
                </FormField>
                <FormField label="HTTP base domain" for-id="integration-http-domain">
                  <Input id="integration-http-domain" v-model="form.httpBaseDomain" />
                </FormField>
                <FormField label="Port from" for-id="integration-port-from">
                  <Input id="integration-port-from" v-model="form.publicPortFrom" type="number" min="1" max="65535" />
                </FormField>
                <FormField label="Port to" for-id="integration-port-to">
                  <Input id="integration-port-to" v-model="form.publicPortTo" type="number" min="1" max="65535" />
                </FormField>
              </div>
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="form.forceHttps" />
                Force HTTPS
              </label>
            </div>
          </AdminSection>

          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="closeDialog">Cancel</Button>
            <Button type="submit" :disabled="pending">{{ pending ? 'Saving…' : 'Save integration' }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="Delete integration"
      description="The backend refuses while templates, bindings or active instances require this integration."
      confirm-label="Delete integration"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="remove"
    />
  </PageContainer>
</template>