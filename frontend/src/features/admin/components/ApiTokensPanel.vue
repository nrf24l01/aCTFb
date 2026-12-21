<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import { API_TOKEN_PRESETS } from '@/features/admin/apiTokensPresets'
import type { ApiTokenPreset } from '@/features/admin/apiTokensPresets'
import { accessApi } from '@/features/access/api'
import { isApiError } from '@/shared/api/errors'
import { formatDateTime, toIsoOrNull } from '@/shared/lib/format'
import type {
  ApiToken,
  ApiTokenCreated,
  ApiTokenGrant,
  PermissionCatalogEntry,
  PermissionScope,
} from '@/shared/types/api'

const props = defineProps<{ userId: string }>()

const { t } = useI18n()

const tokens = ref<ApiToken[]>([])
const loading = ref(true)
const loadError = ref<unknown>(null)
const actionError = ref<unknown>(null)
let loadToken = 0

const catalog = ref<PermissionCatalogEntry[]>([])
const catalogLoading = ref(false)
const catalogLoaded = ref(false)
const catalogError = ref<unknown>(null)

const createOpen = ref(false)
const pending = ref(false)
const formError = ref<unknown>(null)
const problems = reactive<{ name?: string; permissions?: string; scope?: string }>({})
const form = reactive({
  name: '',
  expiresAt: '',
  boardUuid: '',
  moduleUuid: '',
  selected: [] as string[],
})

const created = ref<ApiTokenCreated | null>(null)
const copyStatus = ref<'idle' | 'copied' | 'unavailable'>('idle')

const revokeTarget = ref<ApiToken | null>(null)
const revoking = ref(false)

const SCOPE_ORDER: PermissionScope[] = ['global', 'board', 'module']
const SCOPE_LABELS: Record<PermissionScope, string> = {
  global: 'admin.tokensPanel.scopeGlobal',
  board: 'admin.tokensPanel.scopeBoard',
  module: 'admin.tokensPanel.scopeModule',
}

const groupedCatalog = computed(() => {
  const groups = new Map<PermissionScope, PermissionCatalogEntry[]>()
  for (const entry of catalog.value) {
    const primary = SCOPE_ORDER.find((scope) => entry.scopes.includes(scope)) ?? 'global'
    const bucket = groups.get(primary) ?? []
    bucket.push(entry)
    groups.set(primary, bucket)
  }
  return SCOPE_ORDER
    .map((scope) => ({ scope, label: t(SCOPE_LABELS[scope]), entries: groups.get(scope) ?? [] }))
    .filter((group) => group.entries.length > 0)
})

function resetSecret() {
  created.value = null
  copyStatus.value = 'idle'
}

function resetForm() {
  form.name = ''
  form.expiresAt = ''
  form.boardUuid = ''
  form.moduleUuid = ''
  form.selected = []
  problems.name = undefined
  problems.permissions = undefined
  problems.scope = undefined
  formError.value = null
}

async function loadTokens() {
  const token = ++loadToken
  loading.value = true
  loadError.value = null
  try {
    const response = await accessApi.listApiTokens(props.userId)
    if (token !== loadToken) return
    tokens.value = response.items
  } catch (caught) {
    if (token === loadToken) loadError.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

async function loadCatalog() {
  catalogLoading.value = true
  catalogError.value = null
  try {
    catalog.value = (await accessApi.listPermissions()).items
    catalogLoaded.value = true
  } catch (caught) {
    catalogError.value = caught
    catalogLoaded.value = false
  } finally {
    catalogLoading.value = false
  }
}

function openCreate() {
  resetForm()
  actionError.value = null
  createOpen.value = true
  if (!catalogLoaded.value && !catalogLoading.value) void loadCatalog()
}

function applyPreset(preset: ApiTokenPreset) {
  const available = new Set(catalog.value.map((entry) => entry.permission))
  form.selected = catalogLoaded.value
    ? preset.permissions.filter((permission) => available.has(permission))
    : [...preset.permissions]
}

function togglePermission(permission: string) {
  form.selected = form.selected.includes(permission)
    ? form.selected.filter((item) => item !== permission)
    : [...form.selected, permission]
}

function buildGrants(): { grants: ApiTokenGrant[]; problem?: string } {
  const boardUuid = form.boardUuid.trim()
  const moduleUuid = form.moduleUuid.trim()
  const entries = new Map(catalog.value.map((entry) => [entry.permission, entry]))
  const grants: ApiTokenGrant[] = []

  for (const permission of form.selected) {
    const entry = entries.get(permission)
    if (!entry) continue
    const allowsGlobal = entry.scopes.includes('global')
    const allowsBoard = entry.scopes.includes('board')
    const allowsModule = entry.scopes.includes('module')

    if (allowsGlobal && entry.scopes.length === 1) {
      grants.push({ permission })
      continue
    }
    if (allowsGlobal && !boardUuid && !moduleUuid) {
      grants.push({ permission })
      continue
    }
    if (!boardUuid) {
      return { grants: [], problem: t('admin.tokensPanel.boardRequired') }
    }
    if (moduleUuid && !allowsModule) {
      return { grants: [], problem: t('admin.tokensPanel.narrowModule', { permission }) }
    }
    if (!moduleUuid && !allowsBoard && !allowsModule) {
      return { grants: [], problem: t('admin.tokensPanel.narrowBoard', { permission }) }
    }
    const grant: ApiTokenGrant = { permission, boardUuid }
    if (moduleUuid) grant.moduleUuid = moduleUuid
    grants.push(grant)
  }
  return { grants }
}

async function submitCreate() {
  formError.value = null
  problems.name = form.name.trim() ? undefined : t('admin.tokensPanel.tokenNameRequired')
  problems.permissions = form.selected.length > 0 ? undefined : t('admin.tokensPanel.selectAtLeastOne')
  const built = buildGrants()
  problems.scope = built.problem
  if (problems.name || problems.permissions || problems.scope) return

  pending.value = true
  try {
    const body: {
      name: string
      grants: ApiTokenGrant[]
      expiresAt?: string
    } = {
      name: form.name.trim(),
      grants: built.grants,
    }
    const expiresAt = toIsoOrNull(form.expiresAt)
    if (expiresAt) body.expiresAt = expiresAt
    const result = await accessApi.createApiToken(props.userId, body)
    createOpen.value = false
    resetSecret()
    created.value = result
    await loadTokens()
  } catch (caught) {
    if (isApiError(caught)) {
      problems.name = caught.fieldIssue('name') ?? problems.name
      const grantIssue = caught.fieldIssue('grants')
      if (grantIssue) problems.scope = grantIssue
    }
    formError.value = caught
  } finally {
    pending.value = false
  }
}

function closeCreate() {
  createOpen.value = false
  resetForm()
}

function closeSecret() {
  resetSecret()
}

async function copySecret() {
  if (!created.value) return
  try {
    await navigator.clipboard.writeText(created.value.secret)
    copyStatus.value = 'copied'
  } catch {
    // Clipboard can be unavailable; the visible value stays selectable.
    copyStatus.value = 'unavailable'
  }
}

function askRevoke(token: ApiToken) {
  actionError.value = null
  revokeTarget.value = token
}

async function confirmRevoke() {
  const target = revokeTarget.value
  if (!target) return
  revoking.value = true
  actionError.value = null
  try {
    await accessApi.revokeApiToken(target.uuid)
    revokeTarget.value = null
    await loadTokens()
  } catch (caught) {
    revokeTarget.value = null
    actionError.value = caught
  } finally {
    revoking.value = false
  }
}

function tokenStatus(token: ApiToken): { label: string; tone: 'success' | 'muted' } {
  if (token.revokedAt) return { label: t('admin.tokensPanel.statusRevoked'), tone: 'muted' }
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) {
    return { label: t('admin.tokensPanel.statusExpired'), tone: 'muted' }
  }
  return { label: t('admin.tokensPanel.statusActive'), tone: 'success' }
}

function grantSummary(token: ApiToken): string {
  return token.grants.map((grant) => grant.permission).join(', ') || t('admin.tokensPanel.noGrants')
}

watch(
  () => props.userId,
  () => {
    resetSecret()
    revokeTarget.value = null
    createOpen.value = false
    actionError.value = null
    resetForm()
    void loadTokens()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  loadToken += 1
  resetSecret()
})
</script>

<template>
  <section class="border border-border" aria-labelledby="api-tokens-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div class="min-w-0">
        <h2 id="api-tokens-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {{ t('admin.apiTokens') }}
        </h2>
        <p class="mt-1 max-w-2xl text-xs text-muted-foreground">
          {{ t('admin.tokensPanel.intro') }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" :disabled="loading" @click="loadTokens">{{ t('common.refresh') }}</Button>
        <Button size="sm" @click="openCreate">{{ t('admin.tokensPanel.newToken') }}</Button>
      </div>
    </div>

    <div class="space-y-3 px-4 py-4">
      <ErrorAlert v-if="actionError" :error="actionError" :title="t('admin.tokensPanel.actionFailed')" />
      <LoadingState v-if="loading && tokens.length === 0" :rows="2" />
      <ErrorAlert v-else-if="loadError" :error="loadError" :title="t('admin.tokensPanel.loadFailed')">
        <Button variant="ghost" class="mt-2" @click="loadTokens">{{ t('common.retry') }}</Button>
      </ErrorAlert>
      <EmptyState
        v-else-if="tokens.length === 0"
        :title="t('admin.tokensPanel.empty')"
        :description="t('admin.tokensPanel.emptyBody')"
        :heading-level="3"
      />

      <div v-else class="overflow-x-auto border border-border">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('admin.tokensPanel.token') }}</TableHead>
              <TableHead>{{ t('admin.tokensPanel.prefix') }}</TableHead>
              <TableHead>{{ t('admin.tokensPanel.grants') }}</TableHead>
              <TableHead>{{ t('admin.status') }}</TableHead>
              <TableHead>{{ t('admin.tokensPanel.lastUsed') }}</TableHead>
              <TableHead>{{ t('admin.tokensPanel.expires') }}</TableHead>
              <TableHead class="text-right">{{ t('admin.actions') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="token in tokens" :key="token.uuid" class="border-border">
              <TableCell class="min-w-0">
                <span class="break-words font-medium">{{ token.name }}</span>
                <span class="block text-xs text-muted-foreground">{{ t('admin.tokensPanel.created', { date: formatDateTime(token.createdAt) }) }}</span>
              </TableCell>
              <TableCell class="whitespace-nowrap font-mono text-xs">{{ token.prefix }}</TableCell>
              <TableCell class="min-w-0 text-xs">
                <span class="break-words">{{ grantSummary(token) }}</span>
              </TableCell>
              <TableCell>
                <StatusBadge :label="tokenStatus(token).label" :tone="tokenStatus(token).tone" />
              </TableCell>
              <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
                {{ formatDateTime(token.lastUsedAt) }}
              </TableCell>
              <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
                {{ formatDateTime(token.expiresAt) }}
              </TableCell>
              <TableCell class="text-right">
                <Button
                  v-if="!token.revokedAt"
                  variant="destructive"
                  size="sm"
                  :disabled="revoking"
                  @click="askRevoke(token)"
                >
                  {{ t('admin.tokensPanel.revoke') }}
                </Button>
                <span v-else class="text-xs text-muted-foreground">{{ t('admin.tokensPanel.statusRevoked') }}</span>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>

    <Dialog :open="createOpen" @update:open="(open) => { if (open) createOpen = true; else closeCreate() }">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{{ t('admin.tokensPanel.createTitle') }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.tokensPanel.createBody') }}
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-5" novalidate @submit.prevent="submitCreate">
          <ErrorAlert v-if="formError" :error="formError" :title="t('admin.tokensPanel.createFailed')" />

          <AdminSection :title="t('admin.tokensPanel.tokenIdentity')">
            <div class="space-y-3">
              <FormField :label="t('admin.tokensPanel.tokenName')" for-id="api-token-name" :error="problems.name">
                <Input id="api-token-name" v-model="form.name" autocomplete="off" :maxlength="128" />
              </FormField>
              <FormField
                :label="t('admin.tokensPanel.expiresLabel')"
                for-id="api-token-expires"
                :hint="t('admin.tokensPanel.expiresHint')"
              >
                <Input id="api-token-expires" v-model="form.expiresAt" type="datetime-local" />
              </FormField>
            </div>
          </AdminSection>

          <AdminSection
            :title="t('admin.tokensPanel.scopeSection')"
            :description="t('admin.tokensPanel.scopeBody')"
          >
            <div class="space-y-3">
              <FormField
                :label="t('admin.tokensPanel.boardScopeLabel')"
                for-id="api-token-board-uuid"
                :hint="t('admin.tokensPanel.boardScopeHint')"
                :error="problems.scope"
              >
                <Input id="api-token-board-uuid" v-model="form.boardUuid" autocomplete="off" :placeholder="t('admin.tokensPanel.boardUuidPlaceholder')" />
              </FormField>
              <FormField
                :label="t('admin.tokensPanel.moduleScopeLabel')"
                for-id="api-token-module-uuid"
                :hint="t('admin.tokensPanel.moduleScopeHint')"
              >
                <Input
                  id="api-token-module-uuid"
                  v-model="form.moduleUuid"
                  autocomplete="off"
                  :placeholder="t('admin.tokensPanel.moduleUuidPlaceholder')"
                />
              </FormField>
            </div>
          </AdminSection>

          <AdminSection :title="t('admin.tokensPanel.presets')" :description="t('admin.tokensPanel.presetsBody')">
            <div class="flex flex-wrap gap-2">
              <Button
                v-for="preset in API_TOKEN_PRESETS"
                :key="preset.id"
                type="button"
                variant="outline"
                size="sm"
                :disabled="catalogLoading || pending"
                @click="applyPreset(preset)"
              >
                {{ t(preset.labelKey) }}
              </Button>
            </div>
          </AdminSection>

          <AdminSection
            :title="t('admin.tokensPanel.permissions')"
            :description="t('admin.tokensPanel.permissionsSelected', { count: form.selected.length }, form.selected.length)"
          >
            <LoadingState v-if="catalogLoading" :rows="3" />
            <ErrorAlert v-else-if="catalogError" :error="catalogError" :title="t('admin.tokensPanel.loadPermissionsFailed')">
              <Button type="button" variant="ghost" class="mt-2" @click="loadCatalog">{{ t('common.retry') }}</Button>
            </ErrorAlert>
            <div v-else class="space-y-4">
              <p v-if="problems.permissions" class="text-xs text-status-error-ink">{{ problems.permissions }}</p>
              <fieldset v-for="group in groupedCatalog" :key="group.scope" class="min-w-0 space-y-1">
                <legend class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  {{ group.label }}
                </legend>
                <div class="max-h-56 space-y-1 overflow-y-auto border border-border p-2">
                  <label
                    v-for="entry in group.entries"
                    :key="entry.permission"
                    :data-permission="entry.permission"
                    class="flex min-h-10 cursor-pointer items-start gap-2 text-sm"
                  >
                    <Checkbox
                      :model-value="form.selected.includes(entry.permission)"
                      class="mt-0.5"
                      @update:model-value="togglePermission(entry.permission)"
                    />
                    <span class="min-w-0">
                      <span class="block break-all font-mono text-xs">{{ entry.permission }}</span>
                      <span class="block break-words text-xs text-muted-foreground">{{ entry.description }}</span>
                      <span class="block text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
                        {{ entry.scopes.join(' / ') }}
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>
              <p v-if="!catalogLoading && !catalogError && catalog.length === 0" class="text-xs text-muted-foreground">
                {{ t('admin.tokensPanel.noPermissions') }}
              </p>
            </div>
          </AdminSection>

          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="closeCreate">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="pending || catalogLoading">{{ pending ? t('admin.tokensPanel.creating') : t('admin.tokensPanel.createToken') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(created)" @update:open="(open) => { if (!open) closeSecret() }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ t('admin.tokensPanel.secretTitle') }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.tokensPanel.secretBody') }}
          </DialogDescription>
        </DialogHeader>
        <div v-if="created" class="space-y-3">
          <p class="text-sm font-medium">{{ created.name }}</p>
          <code
            data-slot="api-token-secret"
            :aria-label="t('admin.tokensPanel.secretLabel')"
            class="block select-all break-all border border-border bg-field px-2.5 py-2 font-mono text-xs"
          >{{ created.secret }}</code>
          <div class="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" @click="copySecret">{{ t('admin.tokensPanel.copySecret') }}</Button>
            <span v-if="copyStatus === 'copied'" class="text-xs text-muted-foreground">{{ t('admin.tokensPanel.copied') }}</span>
            <span v-else-if="copyStatus === 'unavailable'" class="text-xs text-muted-foreground">
              {{ t('admin.tokensPanel.clipboardUnavailable') }}
            </span>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" @click="closeSecret">{{ t('common.done') }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(revokeTarget)"
      :title="t('admin.tokensPanel.revokeTitle')"
      :description="t('admin.tokensPanel.revokeBody', { name: revokeTarget?.name ?? t('admin.tokensPanel.thisToken') })"
      :confirm-label="t('admin.tokensPanel.revokeConfirm')"
      destructive
      :pending="revoking"
      @update:open="(open) => { if (!open) revokeTarget = null }"
      @confirm="confirmRevoke"
    />
  </section>
</template>
