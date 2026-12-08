<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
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

const dialogOpen = ref(false)
const editTarget = ref<AdminUser | null>(null)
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

async function load() {
  if (!isAdmin.value) return
  loading.value = true
  error.value = null
  try {
    const page = await accessApi.listUsers(100, 0, query.value.trim())
    items.value = page.items
    total.value = page.total
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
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
                <Button variant="outline" size="sm" :aria-label="`Edit ${user.username}`" @click="openEdit(user)">Edit</Button>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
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
