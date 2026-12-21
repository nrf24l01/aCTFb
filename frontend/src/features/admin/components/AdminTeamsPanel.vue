<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import UserPicker from '@/features/access/components/UserPicker.vue'
import { accessApi } from '@/features/access/api'
import { teamsApi } from '@/features/teams/api'
import type { Team, UserDirectoryEntry } from '@/shared/types/api'

const props = defineProps<{ boardUuid: string }>()

const { t } = useI18n()

const items = ref<Team[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const name = ref('')
const createOpen = ref(false)
const editTarget = ref<Team | null>(null)
const pending = ref(false)
const deleteTarget = ref<Team | null>(null)
const deleting = ref(false)
const memberTeam = ref<Team | null>(null)
const memberUuid = ref('')
const memberName = ref('')
const memberProblem = ref<string | undefined>()
const memberPending = ref(false)

async function searchUsers(query: string): Promise<UserDirectoryEntry[]> {
  // A team member must already be a board participant.
  return (await accessApi.searchBoardUsers(props.boardUuid, query, 'PARTICIPANTS', 20, 0)).items
}

function selectMember(user: UserDirectoryEntry) {
  memberUuid.value = user.uuid
  memberName.value = user.username
  memberProblem.value = undefined
}

async function load() {
  loading.value = true
  error.value = null
  try {
    items.value = (await teamsApi.adminListTeams(props.boardUuid, '', 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editTarget.value = null
  name.value = ''
  createOpen.value = true
}

function openEdit(team: Team) {
  editTarget.value = team
  name.value = team.name
  createOpen.value = true
}

async function save() {
  pending.value = true
  error.value = null
  try {
    if (editTarget.value) await teamsApi.adminUpdateTeam(props.boardUuid, editTarget.value.uuid, name.value.trim())
    else await teamsApi.adminCreateTeam(props.boardUuid, name.value.trim())
    createOpen.value = false
    await load()
  } catch (caught) {
    error.value = caught
  } finally {
    pending.value = false
  }
}

async function removeTeam() {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    await teamsApi.adminDeleteTeam(props.boardUuid, deleteTarget.value.uuid)
    deleteTarget.value = null
    await load()
  } catch (caught) {
    error.value = caught
  } finally {
    deleting.value = false
  }
}

function openMember(team: Team) {
  memberTeam.value = team
  memberUuid.value = ''
  memberName.value = ''
  memberProblem.value = undefined
}

async function addMember() {
  if (!memberTeam.value) return
  memberProblem.value = memberUuid.value ? undefined : t('admin.teams.chooseParticipant')
  if (memberProblem.value) return
  memberPending.value = true
  try {
    await teamsApi.adminAddMember(props.boardUuid, memberTeam.value.uuid, memberUuid.value.trim())
    memberTeam.value = null
    await load()
  } catch (caught) {
    error.value = caught
  } finally {
    memberPending.value = false
  }
}

async function removeMember() {
  if (!memberTeam.value) return
  memberProblem.value = memberUuid.value ? undefined : t('admin.teams.chooseMember')
  if (memberProblem.value) return
  memberPending.value = true
  try {
    await teamsApi.adminRemoveMember(props.boardUuid, memberTeam.value.uuid, memberUuid.value.trim())
    memberTeam.value = null
    await load()
  } catch (caught) {
    error.value = caught
  } finally {
    memberPending.value = false
  }
}

void load()
</script>

<template>
  <section class="border border-border" aria-labelledby="admin-teams-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div>
        <h2 id="admin-teams-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('boards.staff.tabTeams') }}</h2>
        <p class="mt-1 text-xs text-muted-foreground">{{ t('admin.teams.intro') }}</p>
      </div>
      <div class="flex gap-2">
        <Button variant="outline" size="sm" :disabled="loading" @click="load">{{ t('common.refresh') }}</Button>
        <Button size="sm" @click="openCreate">{{ t('admin.teams.create') }}</Button>
      </div>
    </div>
    <div class="space-y-3 px-4 py-4">
      <ErrorAlert v-if="error" :error="error" :title="t('admin.teams.failed')" />
      <LoadingState v-if="loading" :rows="2" />
      <EmptyState v-else-if="items.length === 0" :title="t('admin.teams.empty')" :description="t('admin.teams.emptyBody')" />
      <div v-else class="overflow-x-auto border border-border">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('admin.teams.team') }}</TableHead>
              <TableHead>{{ t('admin.teams.members') }}</TableHead>
              <TableHead class="text-right">{{ t('admin.actions') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="team in items" :key="team.uuid">
              <TableCell>
                <span class="font-medium">{{ team.name }}</span>
                <span class="block font-mono text-[10px] uppercase text-muted-foreground">
                  {{ team.uuid.slice(0, 8) }}
                </span>
              </TableCell>
              <TableCell>{{ team.membersCount }}/{{ team.maxMembers }}</TableCell>
              <TableCell class="text-right">
                <div class="flex justify-end gap-1">
                  <Button variant="outline" size="sm" @click="openMember(team)">{{ t('admin.teams.members') }}</Button>
                  <Button variant="outline" size="sm" @click="openEdit(team)">{{ t('admin.teams.rename') }}</Button>
                  <Button variant="destructive" size="sm" @click="deleteTarget = team">{{ t('common.delete') }}</Button>
                </div>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>

    <Dialog v-model:open="createOpen">
      <DialogContent class="rounded-none border-border bg-black">
        <DialogHeader>
          <DialogTitle>{{ editTarget ? t('admin.teams.renameTitle') : t('admin.teams.create') }}</DialogTitle>
          <DialogDescription>{{ t('admin.teams.dialogBody') }}</DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="save">
          <FormField :label="t('admin.teams.teamName')" for-id="admin-team-name">
            <Input id="admin-team-name" v-model="name" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" @click="createOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="pending || !name.trim()">{{ pending ? t('common.saving') : t('common.save') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog :open="Boolean(memberTeam)" @update:open="(open) => { if (!open) memberTeam = null }">
      <DialogContent class="rounded-none border-border bg-black">
        <DialogHeader>
          <DialogTitle>{{ t('admin.teams.membersTitle', { name: memberTeam?.name }) }}</DialogTitle>
          <DialogDescription>{{ t('admin.teams.membersBody') }}</DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="addMember">
          <UserPicker
            :label="t('admin.teams.participant')"
            :search="searchUsers"
            :placeholder="t('admin.picker.userPlaceholder')"
            @select="selectMember"
          />
          <p v-if="memberName" class="text-xs text-muted-foreground">{{ t('boards.grant.selected', { name: memberName }) }}</p>
          <p v-if="memberProblem" class="text-xs text-love">{{ memberProblem }}</p>
          <DialogFooter>
            <Button type="button" variant="ghost" @click="memberTeam = null">{{ t('common.cancel') }}</Button>
            <Button type="submit" variant="outline" :disabled="memberPending">{{ t('admin.teams.add') }}</Button>
            <Button type="button" variant="destructive" :disabled="memberPending" @click="removeMember">{{ t('admin.teams.remove') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('admin.teams.deleteTitle')"
      :description="t('admin.teams.deleteBody')"
      :confirm-label="t('admin.teams.deleteConfirm')"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="removeTeam"
    />
  </section>
</template>