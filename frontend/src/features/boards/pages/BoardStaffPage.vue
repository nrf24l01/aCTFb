<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import AuditPanel from '@/features/boards/components/AuditPanel.vue'
import AudiencePanel from '@/features/audiences/components/AudiencePanel.vue'
import AdminTeamsPanel from '@/features/admin/components/AdminTeamsPanel.vue'
import ReviewSubmissionsPanel from '@/features/boards/components/ReviewSubmissionsPanel.vue'
import ParticipantsPanel from '@/features/boards/components/ParticipantsPanel.vue'
import RoleBindingsPanel from '@/features/boards/components/RoleBindingsPanel.vue'
import { boardsApi } from '@/features/boards/api/boards'
import {
  canManageParticipants,
  canManageStaff,
  canReadAudit,
  hasBoardPermission,
} from '@/features/boards/permissions'
import { useSession } from '@/features/auth/session'
import type { Board, BoardPermissionsResponse, ModuleListItem } from '@/shared/types/api'

const { t } = useI18n()
const route = useRoute()
const { state } = useSession()
const boardUuid = computed(() => String(route.params.boardUuid))
const globalAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const board = ref<Board | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const modules = ref<ModuleListItem[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const area = ref(typeof route.query.area === 'string' ? route.query.area : '')
let requestId = 0
onBeforeUnmount(() => { requestId += 1 })

const staffAllowed = computed(
  () =>
    canManageStaff(permissions.value) ||
    canManageParticipants(permissions.value) ||
    canReadAudit(permissions.value) ||
    canReadAnySubmissions.value ||
    globalAdmin.value ||
    hasBoardPermission(permissions.value, 'board.audiences.manage'),
)

const canManageAudiences = computed(
  () => globalAdmin.value || hasBoardPermission(permissions.value, 'board.audiences.manage'),
)

const canReadAnySubmissions = computed(
  () =>
    hasBoardPermission(permissions.value, 'module.submissions.read') ||
    Boolean(permissions.value?.modules.some((entry) => entry.permissions.includes('module.submissions.read'))),
)

const canReviewAnySubmissions = computed(
  () =>
    hasBoardPermission(permissions.value, 'module.submissions.review') ||
    Boolean(permissions.value?.modules.some((entry) => entry.permissions.includes('module.submissions.review'))),
)
const areas = computed(() => [
  ...(canManageStaff(permissions.value) ? [{ id: 'staff', label: t('boards.staff.tabStaff') }] : []),
  ...(canManageParticipants(permissions.value) ? [{ id: 'participants', label: t('boards.staff.tabParticipants') }] : []),
  ...(canManageParticipants(permissions.value) && board.value?.participationMode === 'TEAM' ? [{ id: 'teams', label: t('boards.staff.tabTeams') }] : []),
  ...(canReadAnySubmissions.value ? [{ id: 'reviews', label: t('boards.staff.tabReviews') }] : []),
  ...(canManageAudiences.value ? [{ id: 'audiences', label: t('boards.staff.tabAudiences') }] : []),
  ...(canReadAudit(permissions.value) ? [{ id: 'audit', label: t('boards.staff.tabAudit') }] : []),
])
const selectedArea = computed(() => areas.value.some((entry) => entry.id === area.value) ? area.value : areas.value[0]?.id ?? '')

async function load() {
  const id = ++requestId
  loading.value = true
  error.value = null
  board.value = null
  permissions.value = null
  modules.value = []
  try {
    const [loadedBoard, loadedPermissions, modulePage] = await Promise.all([
      boardsApi.getBoard(boardUuid.value),
      boardsApi.getMyPermissions(boardUuid.value),
      boardsApi.listModules(boardUuid.value, { limit: 100 }),
    ])
    if (id !== requestId) return
    board.value = loadedBoard
    permissions.value = loadedPermissions
    modules.value = modulePage.items
    let offset = modulePage.offset + modulePage.items.length
    while (offset < modulePage.total) {
      const page = await boardsApi.listModules(boardUuid.value, { limit: 100, offset })
      if (id !== requestId) return
      modules.value.push(...page.items)
      if (page.items.length === 0) break
      offset = page.offset + page.items.length
    }
  } catch (caught) {
    if (id === requestId) {
      board.value = null
      permissions.value = null
      modules.value = []
      error.value = caught
    }
  } finally {
    if (id === requestId) loading.value = false
  }
}

watch([boardUuid, () => state.user?.uuid], () => void load(), { immediate: true })
</script>

<template>
  <PageContainer>
    <div class="mb-4 text-sm">
      <RouterLink
        :to="`/boards/${boardUuid}`"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ board?.name ?? t('boards.board') }}
      </RouterLink>
    </div>

    <PageHeader :title="t('boards.overview.staffAccess')" :description="board?.name" />

    <LoadingState v-if="loading" :rows="5" />
    <ErrorAlert v-else-if="error" :error="error" :title="t('boards.staff.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
    </ErrorAlert>
    <EmptyState
      v-else-if="!staffAllowed"
      :title="t('boards.staff.noAccess')"
      :description="t('boards.staff.noAccessBody')"
    />
    <Tabs v-else :model-value="selectedArea" @update:model-value="area = String($event)">
      <TabsList class="mb-6 h-auto! max-w-full flex-wrap justify-start gap-1">
        <TabsTrigger v-for="entry in areas" :key="entry.id" :value="entry.id" class="min-h-11">{{ entry.label }}</TabsTrigger>
      </TabsList>
      <TabsContent v-if="selectedArea === 'staff'" value="staff">
        <RoleBindingsPanel
        :key="boardUuid"
        :board-uuid="boardUuid"
        :permissions="permissions"
        :modules="modules"
        :global-admin="globalAdmin"
        @changed="load"
        />
      </TabsContent>
      <TabsContent v-if="selectedArea === 'participants'" value="participants">
        <ParticipantsPanel :key="boardUuid" :board-uuid="boardUuid" @changed="load" />
      </TabsContent>
      <TabsContent v-if="selectedArea === 'teams'" value="teams">
        <AdminTeamsPanel :key="boardUuid" :board-uuid="boardUuid" />
      </TabsContent>
      <TabsContent v-if="selectedArea === 'reviews'" value="reviews">
        <ReviewSubmissionsPanel
        :key="boardUuid"
        :board-uuid="boardUuid"
        :modules="modules"
        :permissions="permissions"
        :can-review="canReviewAnySubmissions"
        />
      </TabsContent>
      <TabsContent v-if="selectedArea === 'audiences' && board" value="audiences">
        <AudiencePanel
        :key="boardUuid"
        :board-uuid="boardUuid"
        :participation-mode="board.participationMode"
        />
      </TabsContent>
      <TabsContent v-if="selectedArea === 'audit'" value="audit">
        <AuditPanel :key="boardUuid" :board-uuid="boardUuid" />
      </TabsContent>
    </Tabs>
  </PageContainer>
</template>
