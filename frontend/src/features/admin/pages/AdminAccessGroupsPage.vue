<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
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
import { plural } from '@/shared/lib/format'
import type { AccessGroup, UserDirectoryEntry } from '@/shared/types/api'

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
  formProblem.value = name.value.trim() ? undefined : 'Enter a group name.'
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
      if (!next.items.length) throw new Error('Could not load the remaining members. Try again.')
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
    <PageHeader title="Access groups">
      <template #actions>
        <Button v-if="isAdmin" @click="openCreate">New group</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      title="Administrator access required"
      description="Access groups are global-admin managed. Board owners can only use groups already assigned to their board."
    />

    <template v-else>
      <form class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="load">
        <Input
          v-model="query"
          type="search"
          aria-label="Search access groups"
          placeholder="Search groups"
          :maxlength="128"
          class="max-w-sm"
        />
        <Button type="submit" variant="outline" :disabled="loading">Search</Button>
        <span v-if="!loading && !error" class="text-xs text-muted-foreground">{{ plural(items.length, 'group') }}</span>
      </form>

      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        feature="access groups"
        title="Could not load access groups"
        disabled-title="Access groups are disabled"
      >
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        title="No access groups"
        :description="query.trim() ? 'No group matches this search.' : 'Create a group, then add members from its member list.'"
      />
      <div v-else class="border border-border">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>Group</TableHead>
              <TableHead>Members</TableHead>
              <TableHead class="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="group in items" :key="group.uuid" class="border-border">
              <TableCell class="font-medium">{{ group.name }}</TableCell>
              <TableCell class="tabular-nums">{{ group.usersCount }}</TableCell>
              <TableCell class="text-right">
                <div class="flex flex-wrap justify-end gap-1">
                  <Button variant="outline" size="sm" :aria-label="`Members of ${group.name}`" @click="openMembers(group)">Members</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    :aria-label="`More actions for ${group.name}`"
                    @click="actionsTarget = group"
                  >
                    More
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <Button v-if="!error && offset < total" variant="outline" class="mt-3" :disabled="loading" @click="loadMoreGroups">Load more groups</Button>
      <ErrorAlert v-if="deleteError" :error="deleteError" title="Could not delete access group" class="mt-4" />
    </template>

    <Dialog v-model:open="editOpen">
      <DialogContent class="rounded-none border-border bg-background">
        <DialogHeader>
          <DialogTitle>{{ editing ? 'Rename access group' : 'New access group' }}</DialogTitle>
          <DialogDescription>Group names are unique. Membership is managed from the member list.</DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="save">
          <ErrorAlert v-if="formError" :error="formError" title="Could not save access group" />
          <FormField label="Name" for-id="group-name" :error="formProblem">
            <Input id="group-name" v-model="name" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="editOpen = false">Cancel</Button>
            <Button type="submit" :disabled="pending">{{ pending ? 'Saving…' : 'Save' }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(actionsTarget)" @update:open="(open) => { if (!open) actionsTarget = null }">
      <DialogContent class="rounded-none border-border bg-background sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ actionsTarget?.name }}</DialogTitle>
          <DialogDescription>Renaming and deletion are separate from membership.</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <Button v-if="actionsTarget" variant="outline" class="w-full justify-start" @click="openEdit(actionsTarget)">
            Rename group…
          </Button>
          <Button variant="ghost" class="w-full justify-start text-destructive" @click="requestDelete">
            Delete group…
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="membersOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Members · {{ membersGroup?.name }}</DialogTitle>
          <DialogDescription>
            Membership takes effect immediately for boards using this group. Search the account directory; raw
            UUIDs are not typed by hand.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-4">
          <UserPicker
            label="Add a member"
            :search="searchMembers"
            :exclude="members.map((member) => member.uuid)"
            :placeholder="memberPending ? 'Working…' : 'Search by username, email or UUID'"
            @select="addMember"
          />
          <ErrorAlert v-if="memberActionError" :error="memberActionError" title="Could not update membership" />
          <LoadingState v-if="membersLoading" :rows="3" />
          <ErrorAlert v-else-if="membersError" :error="membersError" title="Could not load members">
            <Button variant="ghost" class="mt-2" @click="loadMembers">Retry</Button>
          </ErrorAlert>
          <div v-else>
            <p class="mb-2 text-xs text-muted-foreground">{{ plural(members.length, 'member') }}</p>
            <p v-if="members.length === 0" class="border border-border px-3 py-3 text-sm text-muted-foreground">
              No members yet. Search above to add the first account.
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
                  :aria-label="`Remove ${member.username}`"
                  @click="memberToRemove = member"
                >
                  Remove
                </Button>
              </li>
            </ul>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" @click="membersOpen = false">Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="Delete access group"
      description="The backend refuses while the group is in use by a board. User accounts are not deleted."
      confirm-label="Delete group"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="remove"
    />

    <ConfirmDialog
      :open="Boolean(memberToRemove)"
      title="Remove member"
      :description="`Remove ${memberToRemove?.username ?? 'this user'} from ${membersGroup?.name ?? 'the group'}? Boards using this group lose access for that account immediately.`"
      confirm-label="Remove member"
      destructive
      :pending="memberPending"
      @update:open="(open) => { if (!open) memberToRemove = null }"
      @confirm="removeMember"
    />
  </PageContainer>
</template>
