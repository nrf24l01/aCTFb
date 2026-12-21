<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import UserPicker from '@/features/access/components/UserPicker.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import { accessApi } from '@/features/access/api'
import { useSession } from '@/features/auth/session'
import type { AccessGroup, UserDirectoryEntry } from '@/shared/types/api'

const { t } = useI18n()
const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const items = ref<AccessGroup[]>([])
const query = ref('')
const loading = ref(false)
const error = ref<unknown>(null)
const editOpen = ref(false)
const editing = ref<AccessGroup | null>(null)
const name = ref('')
const formProblem = ref<string | undefined>()
const formError = ref<unknown>(null)
const pending = ref(false)
const actionsTarget = ref<AccessGroup | null>(null)
const deleteTarget = ref<AccessGroup | null>(null)
const deleting = ref(false)
const deleteError = ref<unknown>(null)

const membersOpen = ref(false)
const membersGroup = ref<AccessGroup | null>(null)
const members = ref<UserDirectoryEntry[]>([])
const membersLoading = ref(false)
const membersError = ref<unknown>(null)
const memberActionError = ref<unknown>(null)
const memberPending = ref(false)
const memberToRemove = ref<UserDirectoryEntry | null>(null)
const total = ref(0)
const offset = ref(0)
const appliedQuery = ref('')
let loadToken = 0
let memberToken = 0
onBeforeUnmount(() => { loadToken += 1; memberToken += 1 })

function load() { return loadGroups(false) }
function loadMoreGroups() {
  if (loading.value || offset.value >= total.value) return
  return loadGroups(true)
}
async function loadGroups(append: boolean) {
  if (!isAdmin.value) return
  const token = ++loadToken
  const search = query.value.trim()
  if (search !== appliedQuery.value) append = false
  appliedQuery.value = search
  loading.value = true
  error.value = null
  try {
    const page = await accessApi.listGroups(100, append ? offset.value : 0, search)
    if (token !== loadToken) return
    items.value = append ? [...items.value, ...page.items] : page.items
    total.value = page.total
    offset.value = page.offset + page.items.length
  } catch (caught) {
    if (token === loadToken) error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

function openCreate() {
  editing.value = null
  name.value = ''
  formProblem.value = undefined
  formError.value = null
  editOpen.value = true
}

function openEdit(group: AccessGroup) {
  actionsTarget.value = null
  editing.value = group
  name.value = group.name
  formProblem.value = undefined
  formError.value = null
  editOpen.value = true
}

async function save() {
  formProblem.value = name.value.trim() ? undefined : t('admin.groupsPage.enterName')
  if (formProblem.value) return
  pending.value = true
  try {
    if (editing.value) await accessApi.updateGroup(editing.value.uuid, name.value.trim())
    else await accessApi.createGroup(name.value.trim())
    editOpen.value = false
    await load()
  } catch (caught) {
    formProblem.value = undefined
    formError.value = caught
  } finally {
    pending.value = false
  }
}

function requestDelete() {
  deleteError.value = null
  deleteTarget.value = actionsTarget.value
  actionsTarget.value = null
}

async function remove() {
  if (!deleteTarget.value) return
  deleting.value = true
  deleteError.value = null
  try {
    await accessApi.deleteGroup(deleteTarget.value.uuid)
    deleteTarget.value = null
    await load()
  } catch (caught) {
    deleteError.value = caught
  } finally {
    deleting.value = false
  }
}

async function openMembers(group: AccessGroup) {
  membersGroup.value = group
  membersOpen.value = true
  members.value = []
  memberActionError.value = null
  await loadMembers()
}

async function loadMembers() {
  if (!membersGroup.value) return
  const token = ++memberToken
  membersLoading.value = true
  membersError.value = null
  try {
    const groupUuid = membersGroup.value.uuid
    const first = await accessApi.listGroupMembers(groupUuid, 100)
    const all = [...first.items]
    let offset = all.length
    let total = first.total
    while (offset < total) {
      const next = await accessApi.listGroupMembers(groupUuid, 100, offset)
      if (token !== memberToken || membersGroup.value?.uuid !== groupUuid || !membersOpen.value) return
      if (!next.items.length) throw new Error(t('admin.groupsPage.membersIncomplete'))
      all.push(...next.items)
      offset += next.items.length
      total = next.total
    }
    if (token === memberToken && membersGroup.value?.uuid === groupUuid && membersOpen.value) members.value = all
  } catch (caught) {
    if (token === memberToken) membersError.value = caught
  } finally {
    if (token === memberToken) membersLoading.value = false
  }
}

async function searchMembers(searchQuery: string): Promise<UserDirectoryEntry[]> {
  const page = await accessApi.searchUsers(searchQuery, 20, 0)
  return page.items
}

async function addMember(user: UserDirectoryEntry) {
  if (!membersGroup.value) return
  memberPending.value = true
  memberActionError.value = null
  try {
    await accessApi.addGroupMember(membersGroup.value.uuid, user.uuid)
    await loadMembers()
    await load()
  } catch (caught) {
    memberActionError.value = caught
  } finally {
    memberPending.value = false
  }
}

async function removeMember() {
  const user = memberToRemove.value
  if (!membersGroup.value || !user) return
  memberPending.value = true
  memberActionError.value = null
  try {
    await accessApi.removeGroupMember(membersGroup.value.uuid, user.uuid)
    memberToRemove.value = null
    await loadMembers()
    await load()
  } catch (caught) {
    memberActionError.value = caught
  } finally {
    memberPending.value = false
  }
}

void load()
</script>

<template>
  <PageContainer>
    <PageHeader :title="t('admin.accessGroups')">
      <template #actions>
        <Button v-if="isAdmin" @click="openCreate">{{ t('admin.groupsPage.newGroup') }}</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.groupsPage.adminOnlyBody')"
    />

    <template v-else>
      <form class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="load">
        <Input
          v-model="query"
          type="search"
          :aria-label="t('admin.groupsPage.searchLabel')"
          :placeholder="t('admin.picker.groupPlaceholder')"
          :maxlength="128"
          class="max-w-sm"
        />
        <Button type="submit" variant="outline" :disabled="loading">{{ t('common.search') }}</Button>
        <span v-if="!loading && !error" class="text-xs text-muted-foreground">{{ t('admin.groupsPage.count', { count: items.length }, items.length) }}</span>
      </form>

      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        :feature="t('admin.groupsPage.feature')"
        :title="t('admin.groupsPage.loadFailed')"
        :disabled-title="t('admin.groupsPage.disabledTitle')"
      >
        <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        :title="t('admin.groupsPage.empty')"
        :description="query.trim() ? t('admin.groupsPage.emptySearch') : t('admin.groupsPage.emptyBody')"
      />
      <div v-else class="border border-border">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('admin.groupsPage.group') }}</TableHead>
              <TableHead>{{ t('admin.groupsPage.members') }}</TableHead>
              <TableHead class="text-right">{{ t('admin.actions') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="group in items" :key="group.uuid" class="border-border">
              <TableCell class="font-medium">{{ group.name }}</TableCell>
              <TableCell class="tabular-nums">{{ group.usersCount }}</TableCell>
              <TableCell class="text-right">
                <div class="flex flex-wrap justify-end gap-1">
                  <Button variant="outline" size="sm" :aria-label="t('admin.groupsPage.membersOf', { name: group.name })" @click="openMembers(group)">{{ t('admin.groupsPage.members') }}</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    :aria-label="t('admin.groupsPage.moreFor', { name: group.name })"
                    @click="actionsTarget = group"
                  >
                    {{ t('admin.groupsPage.more') }}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <Button v-if="!error && offset < total" variant="outline" class="mt-3" :disabled="loading" @click="loadMoreGroups">{{ t('admin.groupsPage.moreGroups') }}</Button>
      <ErrorAlert v-if="deleteError" :error="deleteError" :title="t('admin.groupsPage.deleteFailed')" class="mt-4" />
    </template>

    <Dialog v-model:open="editOpen">
      <DialogContent class="rounded-none border-border bg-background">
        <DialogHeader>
          <DialogTitle>{{ editing ? t('admin.groupsPage.renameTitle') : t('admin.groupsPage.newTitle') }}</DialogTitle>
          <DialogDescription>{{ t('admin.groupsPage.formBody') }}</DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="save">
          <ErrorAlert v-if="formError" :error="formError" :title="t('admin.groupsPage.saveFailed')" />
          <FormField :label="t('admin.groupsPage.name')" for-id="group-name" :error="formProblem">
            <Input id="group-name" v-model="name" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="editOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="pending">{{ pending ? t('common.saving') : t('common.save') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(actionsTarget)" @update:open="(open) => { if (!open) actionsTarget = null }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ actionsTarget?.name }}</DialogTitle>
          <DialogDescription>{{ t('admin.groupsPage.actionsBody') }}</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button v-if="actionsTarget" variant="outline" class="w-full justify-start" @click="openEdit(actionsTarget)">
            {{ t('admin.groupsPage.renameAction') }}
          </Button>
          <Button variant="ghost" class="w-full justify-start text-destructive" @click="requestDelete">
            {{ t('admin.groupsPage.deleteAction') }}
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="membersOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ t('admin.groupsPage.membersTitle', { name: membersGroup?.name }) }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.groupsPage.membersBody') }}
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-4">
          <UserPicker
            :label="t('admin.groupsPage.addMember')"
            :search="searchMembers"
            :exclude="members.map((member) => member.uuid)"
            :placeholder="memberPending ? t('common.working') : t('admin.picker.userPlaceholder')"
            @select="addMember"
          />
          <ErrorAlert v-if="memberActionError" :error="memberActionError" :title="t('admin.groupsPage.membershipFailed')" />
          <LoadingState v-if="membersLoading" :rows="3" />
          <ErrorAlert v-else-if="membersError" :error="membersError" :title="t('admin.groupsPage.membersFailed')">
            <Button variant="ghost" class="mt-2" @click="loadMembers">{{ t('common.retry') }}</Button>
          </ErrorAlert>
          <div v-else>
            <p class="mb-2 text-xs text-muted-foreground">{{ t('admin.groupsPage.memberCount', { count: members.length }, members.length) }}</p>
            <p v-if="members.length === 0" class="border border-border px-3 py-3 text-sm text-muted-foreground">
              {{ t('admin.groupsPage.noMembers') }}
            </p>
            <ul v-else class="divide-y divide-border border border-border">
              <li
                v-for="member in members"
                :key="member.uuid"
                class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span class="min-w-0">
                  <span class="font-medium">{{ member.username }}</span>
                  <span class="ml-2 break-words text-xs text-muted-foreground">{{ member.email }}</span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  :disabled="memberPending"
                  :aria-label="t('admin.groupsPage.removeNamed', { name: member.username })"
                  @click="memberToRemove = member"
                >
                  {{ t('admin.groupsPage.remove') }}
                </Button>
              </li>
            </ul>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" @click="membersOpen = false">{{ t('common.done') }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('admin.groupsPage.deleteTitle')"
      :description="t('admin.groupsPage.deleteBody')"
      :confirm-label="t('admin.groupsPage.deleteConfirm')"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="remove"
    />

    <ConfirmDialog
      :open="Boolean(memberToRemove)"
      :title="t('admin.groupsPage.removeTitle')"
      :description="t('admin.groupsPage.removeBody', {
        name: memberToRemove?.username ?? t('admin.groupsPage.thisUser'),
        group: membersGroup?.name ?? t('admin.groupsPage.theGroup'),
      })"
      :confirm-label="t('admin.groupsPage.removeConfirm')"
      destructive
      :pending="memberPending"
      @update:open="(open) => { if (!open) memberToRemove = null }"
      @confirm="removeMember"
    />
  </PageContainer>
</template>
