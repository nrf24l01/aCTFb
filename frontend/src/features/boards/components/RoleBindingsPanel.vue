<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import RoleGrantDialog from '@/features/boards/components/RoleGrantDialog.vue'
import RoleExpiryDialog from '@/features/boards/components/RoleExpiryDialog.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { expiryState, grantableRoles } from '@/features/boards/permissions'
import { formatDateTime } from '@/shared/lib/format'
import type { BoardPermissionsResponse, BoardRoleBinding, ModuleListItem } from '@/shared/types/api'

const props = defineProps<{
  boardUuid: string
  permissions: BoardPermissionsResponse | null
  modules: ModuleListItem[]
  globalAdmin: boolean
}>()

const emit = defineEmits<{ (event: 'changed'): void }>()

const { t } = useI18n()

const items = ref<BoardRoleBinding[]>([])
const total = ref(0)
const loading = ref(true)
const error = ref<unknown>(null)
const grantOpen = ref(false)
const editBinding = ref<BoardRoleBinding | null>(null)
const revokeBinding = ref<BoardRoleBinding | null>(null)
const revoking = ref(false)
const revokeError = ref<unknown>(null)

const roles = computed(() => grantableRoles(props.permissions, props.globalAdmin))
const moduleName = (uuid: string | null | undefined) =>
  uuid ? props.modules.find((module) => module.uuid === uuid)?.name ?? uuid : t('boards.roles.boardWide')
const stateLabel = (binding: BoardRoleBinding): string => {
  switch (expiryState(binding)) {
    case 'active':
      return t('boards.roles.stateActive')
    case 'revoked':
      return t('boards.roles.stateRevoked')
    default:
      return t('boards.roles.stateExpired')
  }
}

async function load() {
  loading.value = true
  error.value = null
  try {
    const page = await boardsApi.listRoleBindings(props.boardUuid, { limit: 100 })
    items.value = page.items
    total.value = page.total
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

function onSaved() {
  void load()
  emit('changed')
}

async function revoke() {
  if (!revokeBinding.value) return
  revoking.value = true
  revokeError.value = null
  try {
    await boardsApi.revokeRoleBinding(props.boardUuid, revokeBinding.value.uuid)
    revokeBinding.value = null
    onSaved()
  } catch (caught) {
    revokeError.value = caught
  } finally {
    revoking.value = false
  }
}

void load()
</script>

<template>
  <section class="border border-border" aria-labelledby="roles-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div>
        <h2 id="roles-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {{ t('boards.roles.heading') }}
        </h2>
        <p class="mt-1 text-xs text-muted-foreground">{{ t('boards.roles.note') }}</p>
      </div>
      <div class="flex gap-2">
        <Button variant="outline" size="sm" :disabled="loading" @click="load">{{ t('common.refresh') }}</Button>
        <Button size="sm" :disabled="roles.length === 0" @click="grantOpen = true">{{ t('boards.roles.grant') }}</Button>
      </div>
    </div>

    <div class="px-4 py-4">
      <p class="mb-3 text-xs text-muted-foreground">
        <template v-if="globalAdmin">{{ t('boards.roles.grantableAdmin') }}</template>
        <template v-else>{{ t('boards.roles.grantableOwner') }}</template>
      </p>

      <LoadingState v-if="loading" :rows="3" />
      <ErrorAlert v-else-if="error" :error="error" :title="t('boards.roles.loadFailed')" />
      <EmptyState v-else-if="items.length === 0" :title="t('boards.roles.empty')" :description="t('boards.roles.emptyBody')" />
      <div v-else class="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('boards.roles.user') }}</TableHead>
              <TableHead>{{ t('boards.roles.role') }}</TableHead>
              <TableHead>{{ t('boards.roles.scope') }}</TableHead>
              <TableHead>{{ t('boards.roles.expiry') }}</TableHead>
              <TableHead>{{ t('boards.roles.state') }}</TableHead>
              <TableHead class="text-right">{{ t('boards.roles.actions') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="binding in items" :key="binding.uuid">
              <TableCell>
                <span class="font-medium">{{ binding.user.username }}</span>
                <span class="block text-xs text-muted-foreground">{{ binding.user.uuid }}</span>
              </TableCell>
              <TableCell><Badge variant="outline" class="rounded-none">{{ binding.role }}</Badge></TableCell>
              <TableCell class="text-xs">{{ moduleName(binding.moduleUuid) }}</TableCell>
              <TableCell class="whitespace-nowrap text-xs">{{ formatDateTime(binding.expiresAt) }}</TableCell>
              <TableCell>
                <Badge
                  variant="outline"
                  class="rounded-none"
                  :class="expiryState(binding) === 'active' ? 'border-pine/60 text-pine' : 'border-border text-muted-foreground'"
                >
                  {{ stateLabel(binding) }}
                </Badge>
              </TableCell>
              <TableCell class="text-right">
                <div v-if="expiryState(binding) === 'active'" class="flex justify-end gap-1">
                  <Button variant="outline" size="sm" @click="editBinding = binding">{{ t('boards.roles.editExpiry') }}</Button>
                  <Button variant="destructive" size="sm" @click="revokeBinding = binding; revokeError = null">{{ t('boards.roles.revoke') }}</Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <p class="mt-2 text-xs text-muted-foreground">{{ t('boards.roles.count', { count: total }, total) }}</p>
      </div>
    </div>

    <RoleGrantDialog
      v-model:open="grantOpen"
      :board-uuid="boardUuid"
      :permissions="permissions"
      :modules="modules"
      :global-admin="globalAdmin"
      @saved="onSaved"
    />
    <RoleExpiryDialog
      :open="Boolean(editBinding)"
      :board-uuid="boardUuid"
      :binding="editBinding"
      @update:open="(open) => { if (!open) editBinding = null }"
      @saved="onSaved"
    />
    <ConfirmDialog
      :open="Boolean(revokeBinding)"
      :title="t('boards.roles.revokeTitle')"
      :description="t('boards.roles.revokeBody', {
        user: revokeBinding?.user.username ?? t('boards.roles.userFallback'),
        role: revokeBinding?.role ?? t('boards.roles.roleFallback'),
      })"
      :confirm-label="t('boards.roles.revokeConfirm')"
      destructive
      :pending="revoking"
      @update:open="(open) => { if (!open) revokeBinding = null }"
      @confirm="revoke"
    />
    <ErrorAlert v-if="revokeError" :error="revokeError" :title="t('boards.roles.revokeFailed')" class="m-4" />
  </section>
</template>