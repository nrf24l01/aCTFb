<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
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
import { formatDateTime } from '@/shared/lib/format'
import type { AccessGroup, AdminUser, GlobalRole } from '@/shared/types/api'

const { t } = useI18n()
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
  return roles.includes('admin') ? t('admin.usersPage.roleAdmin') : t('admin.usersPage.roleUser')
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
    email: form.email.trim() ? undefined : t('admin.usersPage.enterEmail'),
    username: form.username.trim() ? undefined : t('admin.usersPage.enterUsername'),
    password: editTarget.value || form.password ? undefined : t('admin.usersPage.enterInitialPassword'),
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
    <PageHeader :title="t('admin.users')">
      <template #actions>
        <Button v-if="isAdmin" @click="openCreate">{{ t('admin.newUser') }}</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.usersPage.adminOnlyBody')"
    />

    <template v-else>
      <form class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="load">
        <Input
          v-model="query"
          type="search"
          :aria-label="t('admin.searchUsers')"
          :placeholder="t('admin.searchUsers')"
          :maxlength="128"
          class="max-w-sm"
        />
        <Button type="submit" variant="outline" :disabled="loading">{{ t('common.search') }}</Button>
        <span v-if="!loading && !error" class="text-xs text-muted-foreground">{{ t('admin.usersPage.count', { count: total }, total) }}</span>
      </form>

      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        :feature="t('admin.usersPage.feature')"
        :title="t('admin.usersPage.loadFailed')"
        :disabled-title="t('admin.usersPage.disabledTitle')"
      >
        <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
      </OperatorLoadFailure>
      <EmptyState
        v-else-if="items.length === 0"
        :title="t('admin.usersPage.empty')"
        :description="query.trim() ? t('admin.usersPage.emptySearch') : t('admin.usersPage.emptyBody')"
      />
      <div v-else class="border border-border">
        <ul data-slot="users-compact" class="divide-y divide-border md:hidden">
          <li v-for="user in items" :key="user.uuid" class="flex min-w-0 items-start gap-3 p-3">
            <div class="min-w-0 flex-1">
              <p class="break-words text-sm font-medium">{{ user.username }}</p>
              <p class="break-all text-xs text-muted-foreground">{{ user.email }}</p>
              <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span>{{ roleLabel(user.roles) }}</span>
                <StatusBadge
                  :label="user.disabled ? t('admin.usersPage.statusDisabled') : t('admin.usersPage.statusActive')"
                  :tone="user.disabled ? 'muted' : 'success'"
                />
                <span>{{ user.emailVerified ? t('admin.usersPage.emailVerified') : t('admin.usersPage.emailUnverified') }}</span>
              </div>
              <details class="mt-2 text-xs">
                <summary class="cursor-pointer py-2">{{ t('admin.usersPage.accountDetails') }}</summary>
                <p class="break-words">{{ t('admin.usersPage.accessGroupsInline', { groups: user.accessGroups.map((group) => group.name).join(', ') || t('common.none') }) }}</p>
                <p class="mt-1">{{ t('admin.usersPage.created', { date: formatDateTime(user.createdAt) }) }}</p>
              </details>
            </div>
            <div class="flex shrink-0 flex-col gap-2">
              <Button variant="outline" size="sm" :aria-label="t('admin.usersPage.editFor', { name: user.username })" @click="openEdit(user)">{{ t('admin.edit') }}</Button>
              <Button
                variant="outline"
                size="sm"
                :aria-label="t('admin.usersPage.tokensForName', { name: user.username })"
                @click="tokensUser = user"
              >
                {{ t('admin.apiTokens') }}
              </Button>
            </div>
          </li>
        </ul>
        <div class="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('admin.user') }}</TableHead>
              <TableHead>{{ t('admin.role') }}</TableHead>
              <TableHead>{{ t('admin.accessGroups') }}</TableHead>
              <TableHead>{{ t('admin.status') }}</TableHead>
              <TableHead>{{ t('admin.createdAt') }}</TableHead>
              <TableHead class="text-right">{{ t('admin.actions') }}</TableHead>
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
                  :label="user.disabled ? t('admin.usersPage.statusDisabled') : t('admin.usersPage.statusActive')"
                  :tone="user.disabled ? 'muted' : 'success'"
                />
                <span class="mt-1 block text-xs text-muted-foreground">
                  {{ user.emailVerified ? t('admin.usersPage.emailVerified') : t('admin.usersPage.emailUnverified') }}
                </span>
              </TableCell>
              <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
                {{ formatDateTime(user.createdAt) }}
              </TableCell>
              <TableCell class="text-right">
                <div class="flex justify-end gap-1">
                  <Button variant="outline" size="sm" :aria-label="t('admin.usersPage.tokensForName', { name: user.username })" @click="tokensUser = user">
                    {{ t('admin.apiTokens') }}
                  </Button>
                  <Button variant="outline" size="sm" :aria-label="t('admin.usersPage.editFor', { name: user.username })" @click="openEdit(user)">{{ t('admin.edit') }}</Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        </div>
      </div>
      <Button v-if="!error && offset < total" variant="outline" class="mt-3" :disabled="loading" @click="loadMore">{{ t('admin.usersPage.moreUsers') }}</Button>

      <section v-if="tokensUser" class="mt-6" :aria-label="t('admin.usersPage.tokensForName', { name: tokensUser.username })">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 text-sm">
            <span class="text-muted-foreground">{{ t('admin.usersPage.tokensFor') }}</span>
            <span class="font-medium"> {{ tokensUser.username }}</span>
          </p>
          <Button variant="ghost" size="sm" @click="tokensUser = null">{{ t('admin.usersPage.closeTokens') }}</Button>
        </div>
        <ApiTokensPanel :user-id="tokensUser.uuid" />
      </section>
    </template>

    <Dialog v-model:open="dialogOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-background sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ editTarget ? t('admin.usersPage.editTitle') : t('admin.usersPage.newTitle') }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.usersPage.dialogBody') }}
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-5" novalidate @submit.prevent="save">
          <ErrorAlert v-if="formError" :error="formError" :title="t('admin.usersPage.saveFailed')" />

          <AdminSection :title="t('admin.usersPage.identity')">
            <div class="space-y-3">
              <FormField :label="t('admin.email')" for-id="admin-user-email" :error="problems.email">
                <Input id="admin-user-email" v-model="form.email" type="email" autocomplete="off" />
              </FormField>
              <FormField :label="t('admin.usersPage.username')" for-id="admin-user-username" :error="problems.username">
                <Input id="admin-user-username" v-model="form.username" autocomplete="off" />
              </FormField>
              <FormField
                v-if="!editTarget"
                :label="t('admin.usersPage.initialPassword')"
                for-id="admin-user-password"
                :hint="t('admin.usersPage.passwordHint')"
                :error="problems.password"
              >
                <Input id="admin-user-password" v-model="form.password" type="password" autocomplete="new-password" />
              </FormField>
            </div>
          </AdminSection>

          <AdminSection
            :title="t('admin.usersPage.privileges')"
            :description="t('admin.usersPage.privilegesBody')"
          >
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="form.isAdmin" />
              {{ t('admin.usersPage.globalAdmin') }}
            </label>
          </AdminSection>

          <AdminSection :title="t('admin.usersPage.accountState')">
            <div class="space-y-1">
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="form.emailVerified" />
                {{ t('admin.usersPage.emailVerified') }}
              </label>
              <label class="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox v-model="form.disabled" />
                {{ t('admin.usersPage.accountDisabled') }}
              </label>
            </div>
          </AdminSection>

          <AdminSection :title="t('admin.accessGroups')" :description="t('admin.usersPage.groupsBody')">
            <div class="space-y-2">
              <Input
                v-model="groupQuery"
                type="search"
                :placeholder="t('admin.picker.groupPlaceholder')"
                :aria-label="t('admin.groupsPage.searchLabel')"
                @update:model-value="loadGroups"
              />
              <ErrorAlert v-if="groupsError" :error="groupsError" :title="t('admin.usersPage.loadGroupsFailed')">
                <Button variant="ghost" class="mt-2" @click="loadGroups">{{ t('common.retry') }}</Button>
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
                  {{ groupQuery.trim() ? t('admin.usersPage.noGroupMatch') : t('admin.usersPage.noGroupsYet') }}
                </p>
              </div>
            </div>
          </AdminSection>

          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="dialogOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="pending">{{ pending ? t('common.saving') : t('admin.usersPage.saveUser') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </PageContainer>
</template>
