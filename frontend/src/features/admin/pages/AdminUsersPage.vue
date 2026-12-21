<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import ApiTokensPanel from '@/features/admin/components/ApiTokensPanel.vue'
import { accessApi } from '@/features/access/api'
import { useSession } from '@/features/auth/session'
import { isApiError } from '@/shared/api/errors'
import { formatDateTime, plural } from '@/shared/lib/format'
import type { AccessGroup, AdminUser, GlobalRole } from '@/shared/types/api'

const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const items = ref<AdminUser[]>([])
const total = ref(0)
const query = ref('')
const loading = ref(false)
const error = ref<unknown>(null)
const groups = ref<AccessGroup[]>([])
const groupQuery = ref('')
const groupsError = ref<unknown>(null)
const offset = ref(0)
const appliedQuery = ref('')
let loadToken = 0
onBeforeUnmount(() => { loadToken += 1 })

const dialogOpen = ref(false)
const editTarget = ref<AdminUser | null>(null)
const tokensUser = ref<AdminUser | null>(null)
const pending = ref(false)
const formError = ref<unknown>(null)
const problems = ref<Record<string, string | undefined>>({})
const form = reactive({
  email: '',
  username: '',
  password: '',
  emailVerified: false,
  disabled: false,
  isAdmin: false,
  accessGroupUuids: [] as string[],
})

/** Human role label; `admin` already implies `user`, so the wall of enums is unnecessary. */
function roleLabel(roles: GlobalRole[]): string {
  return roles.includes('admin') ? 'Global admin' : 'User'
}

function load() { return loadUsers(false) }
function loadMore() {
  if (loading.value || offset.value >= total.value) return
  return loadUsers(true)
}
async function loadUsers(append: boolean) {
  if (!isAdmin.value) return
  const token = ++loadToken
  const search = query.value.trim()
  if (appliedQuery.value !== search) append = false
  appliedQuery.value = search
  loading.value = true
  error.value = null
  try {
    const page = await accessApi.listUsers(100, append ? offset.value : 0, search)
    if (token !== loadToken) return
    items.value = append ? [...items.value, ...page.items] : page.items
    offset.value = page.offset + page.items.length
    total.value = page.total
  } catch (caught) {
    if (token === loadToken) error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

async function loadGroups() {
  groupsError.value = null
  try {
    groups.value = (await accessApi.listGroups(100, 0, groupQuery.value.trim())).items
  } catch (caught) {
    groups.value = []
    groupsError.value = caught
  }
}

function openCreate() {
  editTarget.value = null
  Object.assign(form, {
    email: '',
    username: '',
    password: '',
    emailVerified: false,
    disabled: false,
    isAdmin: false,
    accessGroupUuids: [],
  })
  groupQuery.value = ''
  problems.value = {}
  formError.value = null
  dialogOpen.value = true
}

function openEdit(user: AdminUser) {
  editTarget.value = user
  Object.assign(form, {
    email: user.email,
    username: user.username,
    password: '',
    emailVerified: user.emailVerified,
    disabled: user.disabled,
    isAdmin: user.roles.includes('admin'),
    accessGroupUuids: user.accessGroups.map((group) => group.uuid),
  })
  groupQuery.value = ''
  problems.value = {}
  formError.value = null
  dialogOpen.value = true
}

function toggleGroup(uuid: string) {
  form.accessGroupUuids = form.accessGroupUuids.includes(uuid)
    ? form.accessGroupUuids.filter((id) => id !== uuid)
    : [...form.accessGroupUuids, uuid]
}

async function save() {
  formError.value = null
  problems.value = {
    email: form.email.trim() ? undefined : 'Enter an email.',
    username: form.username.trim() ? undefined : 'Enter a username.',
    password: editTarget.value || form.password ? undefined : 'Enter an initial password.',
  }
  if (Object.values(problems.value).some(Boolean)) return

  const roles: GlobalRole[] = form.isAdmin ? ['user', 'admin'] : ['user']
  pending.value = true
  try {
    if (editTarget.value) {
      await accessApi.updateUser(editTarget.value.uuid, {
        email: form.email.trim(),
        username: form.username.trim(),
        emailVerified: form.emailVerified,
        disabled: form.disabled,
        roles,
        accessGroupUuids: form.accessGroupUuids,
      })
    } else {
      await accessApi.createUser({
        email: form.email.trim(),
        username: form.username.trim(),
        password: form.password,
        emailVerified: form.emailVerified,
        disabled: form.disabled,
        roles,
        accessGroupUuids: form.accessGroupUuids,
      })
    }
    dialogOpen.value = false
    await load()
  } catch (caught) {
    if (isApiError(caught)) {
      problems.value = {
        email: caught.fieldIssue('email'),
        username: caught.fieldIssue('username'),
        password: caught.fieldIssue('password'),
      }
    }
    formError.value = caught
  } finally {
    pending.value = false
  }
}

void load()
void loadGroups()
</script>

<template>
  <PageContainer>
    <PageHeader title="Users">
      <template #actions>
        <Button v-if="isAdmin" @click="openCreate">New user</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      title="Administrator access required"
      description="Only a global admin can list users, change roles or assign access groups."
    />

    <template v-else>
      <form class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="load">
        <Input
          v-model="query"
          type="search"
          aria-label="Search users"
          placeholder="Search users"
          :maxlength="128"
          class="max-w-sm"
        />
        <Button type="submit" variant="outline" :disabled="loading">Search</Button>
        <span v-if="!loading && !error" class="text-xs text-muted-foreground">{{ plural(total, 'user') }}</span>
      </form>

      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        feature="user administration"
        title="Could not load users"
        disabled-title="User administration is disabled"
      >
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        title="No users"
        :description="query.trim() ? 'No account matches this search.' : 'Create the first account or wait for registration.'"
      />
      <div v-else class="border border-border">
        <ul data-slot="users-compact" class="divide-y divide-border md:hidden">
          <li v-for="user in items" :key="user.uuid" class="flex min-w-0 items-start gap-3 p-3">
            <div class="min-w-0 flex-1">
              <p class="break-words text-sm font-medium">{{ user.username }}</p>
              <p class="break-all text-xs text-muted-foreground">{{ user.email }}</p>
              <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span>{{ roleLabel(user.roles) }}</span>
                <StatusBadge :label="user.disabled ? 'Disabled' : 'Active'" :tone="user.disabled ? 'muted' : 'success'" />
                <span>{{ user.emailVerified ? 'Email verified' : 'Email unverified' }}</span>
              </div>
              <details class="mt-2 text-xs">
                <summary class="cursor-pointer py-2">Account details</summary>
                <p class="break-words">Access groups: {{ user.accessGroups.map((group) => group.name).join(', ') || 'None' }}</p>
                <p class="mt-1">Created {{ formatDateTime(user.createdAt) }}</p>
              </details>
            </div>
            <div class="flex shrink-0 flex-col gap-2">
              <Button variant="outline" size="sm" :aria-label="`Edit ${user.username}`" @click="openEdit(user)">Edit</Button>
              <Button
                variant="outline"
                size="sm"
                :aria-label="`API tokens for ${user.username}`"
                @click="tokensUser = user"
              >
                API tokens
              </Button>
            </div>
          </li>
        </ul>
        <div class="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Access groups</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead class="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="user in items" :key="user.uuid" class="border-border">
              <TableCell class="min-w-0">
                <span class="font-medium">{{ user.username }}</span>
                <span class="block break-words text-xs text-muted-foreground">{{ user.email }}</span>
              </TableCell>
              <TableCell class="text-sm">{{ roleLabel(user.roles) }}</TableCell>
              <TableCell class="min-w-0 text-sm">
                <span class="break-words">{{ user.accessGroups.map((group) => group.name).join(', ') || '—' }}</span>
              </TableCell>
              <TableCell>
                <StatusBadge
                  :label="user.disabled ? 'Disabled' : 'Active'"
                  :tone="user.disabled ? 'muted' : 'success'"
                />
                <span class="mt-1 block text-xs text-muted-foreground">
                  {{ user.emailVerified ? 'Email verified' : 'Email unverified' }}
                </span>
              </TableCell>
              <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
                {{ formatDateTime(user.createdAt) }}
              </TableCell>
              <TableCell class="text-right">
                <div class="flex justify-end gap-1">
                  <Button variant="outline" size="sm" :aria-label="`API tokens for ${user.username}`" @click="tokensUser = user">
                    API tokens
                  </Button>
                  <Button variant="outline" size="sm" :aria-label="`Edit ${user.username}`" @click="openEdit(user)">Edit</Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        </div>
      </div>
      <Button v-if="!error && offset < total" variant="outline" class="mt-3" :disabled="loading" @click="loadMore">Load more users</Button>

      <section v-if="tokensUser" class="mt-6" :aria-label="`API tokens for ${tokensUser.username}`">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 text-sm">
            <span class="text-muted-foreground">API tokens for</span>
            <span class="font-medium"> {{ tokensUser.username }}</span>
          </p>
          <Button variant="ghost" size="sm" @click="tokensUser = null">Close tokens</Button>
        </div>
        <ApiTokensPanel :user-id="tokensUser.uuid" />
      </section>
    </template>

    <Dialog v-model:open="dialogOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ editTarget ? 'Edit user' : 'New user' }}</DialogTitle>
          <DialogDescription>
            Account metadata and privileges are separate. Access groups gate PRIVATE boards; they are not board
            roles.
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-5" novalidate @submit.prevent="save">
          <ErrorAlert v-if="formError" :error="formError" title="Could not save user" />

          <AdminSection title="Identity">
            <div class="space-y-3">
              <FormField label="Email" for-id="admin-user-email" :error="problems.email">
                <Input id="admin-user-email" v-model="form.email" type="email" autocomplete="off" />
              </FormField>
              <FormField label="Username" for-id="admin-user-username" :error="problems.username">
                <Input id="admin-user-username" v-model="form.username" autocomplete="off" />
              </FormField>
              <FormField
                v-if="!editTarget"
                label="Initial password"
                for-id="admin-user-password"
                hint="Write-only: the API never returns it."
                :error="problems.password"
              >
                <Input id="admin-user-password" v-model="form.password" type="password" autocomplete="new-password" />
              </FormField>
            </div>
          </AdminSection>

          <AdminSection
            title="Privileges"
            description="The backend refuses to demote or disable the last enabled global admin."
          >
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="form.isAdmin" />
              Global admin
            </label>
          </AdminSection>

          <AdminSection title="Account state">
            <div class="space-y-1">
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="form.emailVerified" />
                Email verified
              </label>
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="form.disabled" />
                Account disabled
              </label>
            </div>
          </AdminSection>

          <AdminSection title="Access groups" description="Select the groups this account belongs to.">
            <div class="space-y-2">
              <Input
                v-model="groupQuery"
                type="search"
                placeholder="Search groups"
                aria-label="Search access groups"
                @update:model-value="loadGroups"
              />
              <ErrorAlert v-if="groupsError" :error="groupsError" title="Could not load access groups">
                <Button variant="ghost" class="mt-2" @click="loadGroups">Retry</Button>
              </ErrorAlert>
              <div v-else class="max-h-48 space-y-1 overflow-y-auto">
                <label v-for="group in groups" :key="group.uuid" class="flex min-h-10 items-center gap-2 text-sm">
                  <Checkbox
                    :model-value="form.accessGroupUuids.includes(group.uuid)"
                    @update:model-value="toggleGroup(group.uuid)"
                  />
                  {{ group.name }}
                </label>
                <p v-if="groups.length === 0" class="text-xs text-muted-foreground">
                  {{ groupQuery.trim() ? 'No group matches this search.' : 'No access groups exist yet.' }}
                </p>
              </div>
            </div>
          </AdminSection>

          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="dialogOpen = false">Cancel</Button>
            <Button type="submit" :disabled="pending">{{ pending ? 'Saving…' : 'Save user' }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </PageContainer>
</template>
