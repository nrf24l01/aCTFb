<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import UserPicker from '@/features/access/components/UserPicker.vue'
import { accessApi } from '@/features/access/api'
import { boardsApi } from '@/features/boards/api/boards'
import type { Page, UserDirectoryEntry, UserSummary } from '@/shared/types/api'

const { t } = useI18n()
const props = defineProps<{ boardUuid: string }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const items = ref<UserSummary[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const addError = ref<unknown>(null)
const adding = ref(false)
const removeTarget = ref<UserSummary | null>(null)
const removing = ref(false)
const removeError = ref<unknown>(null)
const page = ref<Page<UserSummary> | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
    page.value = await boardsApi.listParticipants(props.boardUuid, { limit: 100 })
    items.value = page.value.items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

async function searchUsers(query: string): Promise<UserDirectoryEntry[]> {
  // Adding a participant needs the broader directory, which the server only
  // allows with board.participants.manage.
  const response = await accessApi.searchBoardUsers(props.boardUuid, query, 'DIRECTORY', 20, 0)
  return response.items
}

async function add(user: UserDirectoryEntry) {
  addError.value = null
  adding.value = true
  try {
    await boardsApi.addParticipant(props.boardUuid, { userUuid: user.uuid })
    await load()
    emit('changed')
  } catch (caught) {
    addError.value = caught
  } finally {
    adding.value = false
  }
}

async function remove() {
  if (!removeTarget.value) return
  removing.value = true
  removeError.value = null
  try {
    await boardsApi.removeParticipant(props.boardUuid, removeTarget.value.uuid)
    removeTarget.value = null
    await load()
    emit('changed')
  } catch (caught) {
    removeError.value = caught
  } finally {
    removing.value = false
  }
}

void load()
</script>

<template>
  <section class="border border-border" aria-labelledby="participants-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div>
        <h2 id="participants-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {{ t('boards.participants.heading') }}
        </h2>
        <p class="mt-1 text-xs text-muted-foreground">{{ t('boards.participants.note') }}</p>
      </div>
      <Button variant="outline" size="sm" :disabled="loading" @click="load">{{ t('common.refresh') }}</Button>
    </div>

    <div class="space-y-4 px-4 py-4">
      <form class="space-y-3 border-b border-border pb-4" novalidate @submit.prevent>
        <ErrorAlert v-if="addError" :error="addError" :title="t('boards.participants.addFailed')" />
        <UserPicker
          :label="t('boards.participants.add')"
          :search="searchUsers"
          :exclude="items.map((user) => user.uuid)"
          :placeholder="adding ? t('boards.participants.adding') : t('boards.participants.searchPlaceholder')"
          @select="add"
        />
      </form>

      <LoadingState v-if="loading" :rows="3" />
      <ErrorAlert v-else-if="error" :error="error" :title="t('boards.participants.loadFailed')" />
      <EmptyState v-else-if="items.length === 0" :title="t('boards.participants.empty')" :description="t('boards.participants.emptyBody')" />
      <div v-else class="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('boards.participants.user') }}</TableHead>
              <TableHead class="text-right">{{ t('boards.participants.actions') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="user in items" :key="user.uuid" class="border-border">
              <TableCell>
                <span class="font-medium">{{ user.username }}</span>
                <span class="block text-xs text-muted-foreground">{{ user.uuid }}</span>
              </TableCell>
              <TableCell class="text-right">
                <Button variant="destructive" size="sm" @click="removeTarget = user; removeError = null">
                  {{ t('boards.participants.remove') }}
                </Button>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <p class="mt-2 text-xs text-muted-foreground">{{ t('boards.participants.count', { count: page?.total ?? items.length }, page?.total ?? items.length) }}</p>
      </div>
    </div>

    <ConfirmDialog
      :open="Boolean(removeTarget)"
      :title="t('boards.participants.removeTitle')"
      :description="t('boards.participants.removeBody', { name: removeTarget?.username ?? t('boards.participants.nameFallback') })"
      :confirm-label="t('boards.participants.removeConfirm')"
      destructive
      :pending="removing"
      @update:open="(open) => { if (!open) removeTarget = null }"
      @confirm="remove"
    />
    <ErrorAlert v-if="removeError" :error="removeError" :title="t('boards.participants.removeFailed')" class="m-4" />
  </section>
</template>