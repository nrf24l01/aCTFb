<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import { instancesApi } from '@/features/instances/api'
import { useSession } from '@/features/auth/session'
import { formatDateTime } from '@/shared/lib/format'
import type { Instance } from '@/shared/types/api'

const { t } = useI18n()
const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)
const items = ref<Instance[]>([])
const loading = ref(false)
const error = ref<unknown>(null)
const boardUuid = ref('')
const moduleUuid = ref('')
const status = ref('')
const selected = ref<Instance | null>(null)
const detailsOpen = ref(false)
const actionError = ref<unknown>(null)
const busy = ref(false)
const destroyOpen = ref(false)

async function load() {
  if (!isAdmin.value) return
  loading.value = true
  error.value = null
  try {
    items.value = (await instancesApi.adminList({
      limit: 100,
      boardUuid: boardUuid.value.trim() || undefined,
      moduleUuid: moduleUuid.value.trim() || undefined,
      status: status.value.trim() || undefined,
    })).items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

async function open(instance: Instance) {
  selected.value = instance
  detailsOpen.value = true
  actionError.value = null
  try {
    selected.value = await instancesApi.adminGet(instance.uuid)
  } catch (caught) {
    actionError.value = caught
  }
}

async function action(next: 'RESET' | 'DESTROY' | 'EXTEND') {
  if (!selected.value) return
  busy.value = true
  actionError.value = null
  try {
    selected.value = await instancesApi.adminAction(selected.value.uuid, next)
    destroyOpen.value = false
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

function endpointLines(instance: Instance): number {
  return instance.nodes.reduce((total, node) => total + node.endpoints.length, 0)
}

function scopeLabel(scope: Instance['scope']): string {
  return scope === 'TASK' ? t('admin.instancesPage.scopeTask') : t('admin.instancesPage.scopePentest')
}

void load()
</script>

<template>
  <PageContainer>
    <PageHeader :title="t('navigation.instances')" />

    <EmptyState
      v-if="!isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.instancesPage.adminOnlyBody')"
    />

    <template v-else>
      <form
        class="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem_auto] sm:items-end"
        :aria-label="t('admin.instancesPage.filterLabel')"
        @submit.prevent="load"
      >
        <label class="space-y-1">
          <span class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('admin.instancesPage.boardUuid') }}
          </span>
          <Input v-model="boardUuid" :placeholder="t('admin.instancesPage.allBoards')" autocomplete="off" spellcheck="false" />
        </label>
        <label class="space-y-1">
          <span class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('admin.instancesPage.moduleUuid') }}
          </span>
          <Input v-model="moduleUuid" :placeholder="t('admin.instancesPage.allModules')" autocomplete="off" spellcheck="false" />
        </label>
        <label class="space-y-1">
          <span class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('admin.status') }}
          </span>
          <Input v-model="status" :placeholder="t('admin.instancesPage.anyStatus')" autocomplete="off" spellcheck="false" />
        </label>
        <Button type="submit" variant="outline" :disabled="loading">{{ t('admin.instancesPage.filter') }}</Button>
      </form>

      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        :feature="t('admin.instancesPage.feature')"
        :title="t('admin.instancesPage.loadFailed')"
        :disabled-title="t('admin.instancesPage.disabledTitle')"
      >
        <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        :title="t('admin.instancesPage.empty')"
        :description="boardUuid || moduleUuid || status ? t('admin.instancesPage.emptyFiltered') : t('admin.instancesPage.emptyBody')"
      />
      <template v-else>
        <p class="mb-2 text-xs text-muted-foreground">{{ t('admin.instancesPage.count', { count: items.length }, items.length) }}</p>
        <div class="border border-border">
          <Table>
            <TableHeader>
              <TableRow class="border-border hover:bg-transparent">
                <TableHead>{{ t('admin.instancesPage.instance') }}</TableHead>
                <TableHead>{{ t('admin.instancesPage.scope') }}</TableHead>
                <TableHead>{{ t('admin.instancesPage.boardModule') }}</TableHead>
                <TableHead>{{ t('admin.instancesPage.owner') }}</TableHead>
                <TableHead>{{ t('admin.status') }}</TableHead>
                <TableHead>{{ t('admin.instancesPage.expires') }}</TableHead>
                <TableHead class="text-right">{{ t('admin.actions') }}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="instance in items" :key="instance.uuid" class="border-border align-top">
                <TableCell class="min-w-0">
                  <code class="block break-all font-mono text-xs">{{ instance.uuid }}</code>
                  <span class="text-xs text-muted-foreground">{{ t('admin.instancesPage.endpoints', { count: endpointLines(instance) }, endpointLines(instance)) }}</span>
                </TableCell>
                <TableCell class="text-xs">{{ scopeLabel(instance.scope) }}</TableCell>
                <TableCell class="min-w-0 text-xs">
                  <code class="block break-all font-mono">{{ instance.boardUuid }}</code>
                  <code class="block break-all font-mono text-muted-foreground">{{ instance.moduleUuid }}</code>
                </TableCell>
                <TableCell class="min-w-0 text-xs">
                  <span class="block break-words">{{ instance.owner.name }}</span>
                  <span class="text-muted-foreground">{{ instance.owner.type }}</span>
                </TableCell>
                <TableCell><StatusBadge :status="instance.status" /></TableCell>
                <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
                  {{ formatDateTime(instance.expiresAt) }}
                </TableCell>
                <TableCell class="text-right">
                  <Button variant="outline" size="sm" :aria-label="t('admin.instancesPage.detailsFor', { uuid: instance.uuid })" @click="open(instance)">
                    {{ t('admin.instancesPage.details') }}
                  </Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </template>
    </template>

    <Dialog v-model:open="detailsOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{{ t('admin.instancesPage.runtimeTitle') }}</DialogTitle>
          <DialogDescription class="break-all font-mono text-xs">{{ selected?.uuid }}</DialogDescription>
        </DialogHeader>

        <div v-if="selected" class="space-y-5">
          <ErrorAlert v-if="actionError" :error="actionError" :title="t('admin.instancesPage.actionFailed')" />

          <AdminSection :title="t('navigation.lifecycle')">
            <div class="grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <p class="text-xs text-muted-foreground">{{ t('admin.status') }}</p>
                <StatusBadge :status="selected.status" />
              </div>
              <div>
                <p class="text-xs text-muted-foreground">{{ t('admin.instancesPage.expires') }}</p>
                <p>{{ formatDateTime(selected.expiresAt) }}</p>
              </div>
              <div>
                <p class="text-xs text-muted-foreground">{{ t('admin.instancesPage.remaining') }}</p>
                <p>{{ selected.remainingSeconds === null || selected.remainingSeconds === undefined ? '—' : `${selected.remainingSeconds} s` }}</p>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <Button variant="outline" size="sm" :disabled="busy" @click="action('RESET')">{{ t('admin.pentest.reset') }}</Button>
              <Button variant="outline" size="sm" :disabled="busy" @click="action('EXTEND')">{{ t('admin.instancesPage.extend') }}</Button>
              <Button
                variant="ghost"
                size="sm"
                class="text-destructive"
                :disabled="busy"
                @click="destroyOpen = true"
              >
                {{ t('admin.instancesPage.destroyAction') }}
              </Button>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ t('admin.instancesPage.actionsNote') }}
            </p>
          </AdminSection>

          <AdminSection :title="t('admin.instancesPage.nodesTitle')">
            <p v-if="selected.nodes.length === 0" class="text-sm text-muted-foreground">
              {{ t('admin.instancesPage.nodesEmpty') }}
            </p>
            <div v-else class="space-y-3">
              <div v-for="node in selected.nodes" :key="node.uuid" class="border border-border p-3">
                <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span class="min-w-0 break-words">
                    <span class="font-medium">{{ node.name }}</span>
                    <span class="ml-2 font-mono text-xs text-muted-foreground">{{ node.key }}</span>
                  </span>
                  <StatusBadge :status="node.status" />
                </div>
                <p class="mt-1 text-xs text-muted-foreground">{{ t('admin.instancesPage.kind', { kind: node.kind }) }}</p>
                <div v-if="node.endpoints.length > 0" class="mt-2 overflow-x-auto">
                  <table class="w-full text-left text-xs">
                    <thead>
                      <tr class="border-b border-border text-muted-foreground">
                        <th class="py-1 pr-3 font-medium">{{ t('admin.instancesPage.endpoint') }}</th>
                        <th class="py-1 pr-3 font-medium">{{ t('admin.instancesPage.address') }}</th>
                        <th class="py-1 pr-3 font-medium">{{ t('admin.instancesPage.exposure') }}</th>
                        <th class="py-1 font-medium">{{ t('admin.instancesPage.url') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="endpoint in node.endpoints" :key="endpoint.key" class="border-b border-border last:border-0">
                        <td class="py-1 pr-3 font-mono">{{ endpoint.key }}</td>
                        <td class="py-1 pr-3 font-mono">{{ endpoint.host }}:{{ endpoint.port }}</td>
                        <td class="py-1 pr-3">{{ endpoint.exposure }}</td>
                        <td class="break-all py-1 font-mono">{{ endpoint.url || '—' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </AdminSection>
        </div>

        <div class="flex justify-end">
          <Button type="button" variant="ghost" @click="detailsOpen = false">{{ t('common.close') }}</Button>
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      v-model:open="destroyOpen"
      :title="t('admin.instancesPage.destroyTitle')"
      :description="t('admin.instancesPage.destroyBody')"
      :confirm-label="t('admin.instancesPage.destroyConfirm')"
      destructive
      :pending="busy"
      @confirm="action('DESTROY')"
    />
  </PageContainer>
</template>