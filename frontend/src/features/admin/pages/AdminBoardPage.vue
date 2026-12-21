<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import InviteCodePanel from '@/features/boards/components/InviteCodePanel.vue'
import JoinCodePanel from '@/features/boards/components/JoinCodePanel.vue'
import ReviewSubmissionsPanel from '@/features/boards/components/ReviewSubmissionsPanel.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import AdminModuleSection from '@/features/admin/components/AdminModuleSection.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { loadAllAdminModules } from '@/features/admin/studio/loadAllAdminModules'
import { moduleFormatLabel } from '@/features/boards/format'
import {
  canCreateModule,
  canDeleteModule,
  canManageModuleTasks,
  canManageModule,
  canManageParticipants,
  canManageStaff,
  canReadAudit,
  hasBoardPermission,
} from '@/features/boards/permissions'
import { accessModeLabel, participationLabel } from '@/features/boards/accessMode'
import type { AdminBoard, AdminModule, BoardPermissionsResponse } from '@/shared/types/api'

/**
 * Board Studio.
 *
 * Board-scoped organizer workspace: Content (module master-detail), Reviews,
 * Access (registration and join codes) and Settings (lifecycle). The active
 * section is presentation state in `?section=`, the selected module in
 * `?module=`, so a reload, a Back/Forward step or a shared link restores the
 * same workspace.
 *
 * The Studio destination list itself belongs to the application shell: this
 * page renders no second navigation, so exactly one destination is active at a
 * time. Every control is gated by the live scoped permission response; there is
 * no client-side admin bypass and the backend re-checks each write.
 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const boardUuid = computed(() => String(route.params.boardUuid))

const board = ref<AdminBoard | null>(null)
const permissions = ref<BoardPermissionsResponse | null>(null)
const permissionsError = ref<unknown>(null)
const modules = ref<AdminModule[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const refreshError = ref<unknown>(null)
const actionError = ref<unknown>(null)
const actionPending = ref(false)

/**
 * The legacy invite panel is a compatibility view for boards created before
 * join codes. It is never mounted automatically: it needs the deprecated route,
 * which answers 422 for every board that has no legacy credential, and the
 * canonical join code panel is the primary code management surface.
 */
const legacyInviteOpen = ref(false)
const lifecycleOpen = ref(false)
const deleteModule = ref<AdminModule | null>(null)
const deleteModulePending = ref(false)
const deleteModuleError = ref<unknown>(null)
const archiveOpen = ref(false)
const deleteBoardOpen = ref(false)

/** Board settings and module authoring live on their own full pages. */
const boardSettingsPath = computed(() => `/admin/boards/${boardUuid.value}/settings`)
const newModulePath = computed(() => `/admin/boards/${boardUuid.value}/modules/new`)

const canEditBoard = computed(() => hasBoardPermission(permissions.value, 'board.update'))
const canPublish = computed(() => hasBoardPermission(permissions.value, 'board.publish'))
const canDeleteBoard = computed(() => hasBoardPermission(permissions.value, 'board.delete'))
const canCreate = computed(() => canCreateModule(permissions.value))
const canOpenStaff = computed(
  () =>
    canManageStaff(permissions.value) ||
    canManageParticipants(permissions.value) ||
    canReadAudit(permissions.value) ||
    hasBoardPermission(permissions.value, 'board.audiences.manage'),
)

function moduleCanEdit(module: AdminModule) {
  return canManageModule(permissions.value, module.uuid)
}
function moduleCanDelete(module: AdminModule) {
  return canDeleteModule(permissions.value, module.uuid)
}
function moduleCanManageTasks(module: AdminModule) {
  return canManageModuleTasks(permissions.value, module.uuid)
}

const canManageContent = computed(
  () =>
    canCreate.value ||
    modules.value.some(
      (module) =>
        moduleCanEdit(module) || moduleCanDelete(module) || moduleCanManageTasks(module),
    ),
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

/**
 * Sections this scope may actually open. The shell owns the visible destination
 * list; this page only needs to know which `?section=` values resolve and which
 * one to fall back to.
 */
const sections = computed(() =>
  [
    { value: 'content', available: canManageContent.value },
    { value: 'reviews', available: canReadAnySubmissions.value },
    { value: 'access', available: canEditBoard.value },
    {
      value: 'settings',
      available: canEditBoard.value || canPublish.value || canDeleteBoard.value,
    },
  ].filter((section) => section.available),
)

const requestedSection = computed(() =>
  typeof route.query.section === 'string' ? route.query.section : 'content',
)
const activeSection = computed(() => {
  const match = sections.value.find((section) => section.value === requestedSection.value)
  return match?.value ?? sections.value[0]?.value ?? 'content'
})

const hasAnyControl = computed(() => sections.value.length > 0 || canOpenStaff.value)

const requestedModuleUuid = computed(() =>
  typeof route.query.module === 'string' ? route.query.module : null,
)
// Server order is preserved: the fallback is simply the first module the API
// returned, never a client-side sort.
const selectedModule = computed(() => {
  const requested = modules.value.find((module) => module.uuid === requestedModuleUuid.value)
  return requestedModuleUuid.value ? requested ?? null : modules.value[0] ?? null
})

function selectModule(moduleUuid: string) {
  if (selectedModule.value?.uuid === moduleUuid) return
  void router.replace({ path: `/admin/boards/${boardUuid.value}`, query: { section: 'content', module: moduleUuid } })
}

let loadToken = 0

/**
 * `initial` owns the page skeleton; `refresh` re-reads board and modules after a
 * task mutation without unmounting the content pane, so filters, page and focus
 * survive. A failed refresh is reported above the content instead of replacing
 * data that is still authorized and usable.
 */
async function load(mode: 'initial' | 'refresh' = 'initial') {
  const token = ++loadToken
  if (mode === 'initial') {
    loading.value = true
    error.value = null
  } else {
    refreshError.value = null
  }
  try {
    const uuid = boardUuid.value
    const [loadedBoard, modulePage] = await Promise.all([
      boardsApi.getAdminBoard(uuid),
      boardsApi.listAdminModules(uuid, { limit: 100 }),
    ])
    if (token !== loadToken) return
    // Page one was fetched beside the board; the shared helper walks the rest.
    // A walk cut short (broken pagination) is surfaced, never rendered silently.
    const moduleWalk = await loadAllAdminModules(uuid, { resume: modulePage })
    if (token !== loadToken) return
    if (moduleWalk.items.length < moduleWalk.total) {
      throw new Error(t('studio.boardPage.remainingModules'))
    }
    board.value = loadedBoard
    modules.value = moduleWalk.items
    permissionsError.value = null
    try {
      const loaded = await boardsApi.getMyPermissions(uuid)
      if (token !== loadToken) return
      permissions.value = loaded
    } catch (caught) {
      if (token !== loadToken) return
      permissions.value = null
      permissionsError.value = caught
    }
  } catch (caught) {
    if (token !== loadToken) return
    if (mode === 'initial') error.value = caught
    else refreshError.value = caught
  } finally {
    if (token === loadToken && mode === 'initial') loading.value = false
  }
}

function refresh() {
  void load('refresh')
}

// §1: a summary before publication — module names, enabled state, task counts —
// so publishing is a deliberate, informed action, not a blind click.
const publishOpen = ref(false)
const publishLoading = ref(false)
const publishError = ref<unknown>(null)
interface PublishSummaryRow { uuid: string; name: string; types: string; tasks: number; enabled: boolean }
const publishSummary = ref<PublishSummaryRow[]>([])

async function summarizeForPublish() {
  publishOpen.value = true
  publishLoading.value = true
  publishError.value = null
  try {
    const rows: PublishSummaryRow[] = []
    for (const module of modules.value) {
      let tasks = 0
      try {
        const page = await boardsApi.listAdminTasks(boardUuid.value, module.uuid, { limit: 100, offset: 0 })
        tasks = page.total
      } catch {
        tasks = 0
      }
      rows.push({
        uuid: module.uuid,
        name: module.name,
        types: (module.allowedTaskTypes ?? []).join(', ') || module.type,
        tasks,
        enabled: module.enabled,
      })
    }
    publishSummary.value = rows
  } catch (caught) {
    publishError.value = caught
  } finally {
    publishLoading.value = false
  }
}

function confirmPublish() {
  void runAction('PUBLISH').then(() => { publishOpen.value = false })
}

async function runAction(action: 'PUBLISH' | 'UNPUBLISH' | 'ARCHIVE') {
  actionPending.value = true
  actionError.value = null
  try {
    await boardsApi.boardAction(boardUuid.value, action)
    archiveOpen.value = false
    await load('refresh')
  } catch (caught) {
    actionError.value = caught
  } finally {
    actionPending.value = false
  }
}

async function removeModule() {
  if (!deleteModule.value) return
  deleteModulePending.value = true
  deleteModuleError.value = null
  try {
    await boardsApi.deleteModule(boardUuid.value, deleteModule.value.uuid)
    deleteModule.value = null
    await load('refresh')
  } catch (caught) {
    deleteModuleError.value = caught
  } finally {
    deleteModulePending.value = false
  }
}

async function removeBoard() {
  actionPending.value = true
  actionError.value = null
  try {
    await boardsApi.deleteBoard(boardUuid.value)
    deleteBoardOpen.value = false
    await load('refresh')
  } catch (caught) {
    actionError.value = caught
  } finally {
    actionPending.value = false
  }
}

function onModuleDeleted() {
  deleteModuleError.value = null
  deleteModule.value = selectedModule.value
}

watch(boardUuid, () => {
  board.value = null
  modules.value = []
  permissions.value = null
  refreshError.value = null
  void load('initial')
})

void load()
</script>

<template>
  <PageContainer>
    <div class="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <RouterLink
        to="/admin/boards"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ t('admin.boardsAdmin.heading') }}
      </RouterLink>
      <RouterLink :to="`/boards/${boardUuid}`" class="text-muted-foreground underline decoration-border underline-offset-4">
        {{ t('studio.boardPage.viewAsParticipant') }}
      </RouterLink>
    </div>

    <LoadingState v-if="loading" :rows="6" />
    <ErrorAlert v-else-if="error" :error="error" :title="t('studio.boardPage.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load('initial')">{{ t('common.retry') }}</Button>
    </ErrorAlert>
    <ErrorAlert v-else-if="!hasAnyControl && permissionsError" :error="permissionsError" :title="t('studio.boardPage.permissionsFailed')">
      <Button variant="ghost" class="mt-2" @click="load('initial')">{{ t('common.retry') }}</Button>
    </ErrorAlert>
    <EmptyState
      v-else-if="!hasAnyControl"
      :title="t('studio.boardPage.noAccessTitle')"
      :description="t('studio.boardPage.noAccessBody')"
    />

    <template v-else-if="board">
      <PageHeader :title="board.name" :description="`${board.slug} · ${accessModeLabel(board.accessMode, t)} · ${participationLabel(board.participationMode, t)}`">
        <template #actions>
          <StatusPill :status="board.status" />
        </template>
      </PageHeader>

      <ErrorAlert
        v-if="refreshError"
        :error="refreshError"
        :title="t('studio.boardPage.refreshFailed')"
        class="mb-4"
      >
        <Button variant="ghost" class="mt-2" @click="refresh">{{ t('common.retry') }}</Button>
      </ErrorAlert>

      <ErrorAlert v-if="actionError" :error="actionError" :title="t('studio.boardPage.actionFailed')" class="mb-4" />

      <EmptyState
        v-if="sections.length === 0"
        :title="t('studio.boardPage.scopedStaffTitle')"
        :description="t('studio.boardPage.scopedStaffBody')"
      >
        <Button as-child variant="outline" size="sm">
          <RouterLink :to="`/boards/${boardUuid}/staff`">{{ t('studio.boardPage.openStaffAccess') }}</RouterLink>
        </Button>
      </EmptyState>

      <!-- Content: module picker plus one module at a time. -->
      <div v-if="activeSection === 'content' && canManageContent" class="studio-content" data-slot="studio-content">
        <div class="studio-modules">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.boardPage.modulesHeading') }}</h2>
            <Button v-if="canCreate" as-child variant="outline" size="sm">
              <RouterLink :to="newModulePath">{{ t('studio.pages.moduleEditor.createTitle') }}</RouterLink>
            </Button>
          </div>
          <EmptyState
            v-if="modules.length === 0"
            :title="t('studio.boardPage.noModules')"
            :description="t('studio.boardPage.noModulesBody')"
          />
          <nav v-else :aria-label="t('studio.boardPage.modulesHeading')">
            <ul class="studio-module-list">
              <li v-for="module in modules" :key="module.uuid">
                <button
                  type="button"
                  class="studio-module-option"
                  :class="{ 'studio-module-option--current': selectedModule?.uuid === module.uuid }"
                  :aria-current="selectedModule?.uuid === module.uuid ? 'true' : undefined"
                  @click="selectModule(module.uuid)"
                >
                  <span class="block min-w-0 break-words text-left text-sm font-medium">{{ module.name }}</span>
                  <span class="block text-left text-xs text-muted-foreground">
                    {{ moduleFormatLabel(module.type, module.allowedTaskTypes, t) }}{{ module.enabled ? '' : t('studio.boardPage.disabledSuffix') }}
                  </span>
                </button>
              </li>
            </ul>
          </nav>
        </div>

        <div class="studio-module-select">
          <label for="studio-module-picker" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('boards.module') }}
          </label>
          <select
            id="studio-module-picker"
            :value="selectedModule?.uuid ?? ''"
            class="h-11 w-full border border-border bg-background px-2 text-sm"
            :disabled="modules.length === 0"
            @change="selectModule(($event.target as HTMLSelectElement).value)"
          >
            <option v-if="modules.length === 0" value="">{{ t('studio.boardPage.noModules') }}</option>
            <option v-for="module in modules" :key="module.uuid" :value="module.uuid">
              {{ module.name }} — {{ moduleFormatLabel(module.type, module.allowedTaskTypes, t) }}
            </option>
          </select>
          <div v-if="canCreate" class="mt-1">
            <Button as-child variant="outline" size="sm" class="w-full">
              <RouterLink :to="newModulePath">{{ t('studio.pages.moduleEditor.createTitle') }}</RouterLink>
            </Button>
          </div>
        </div>

        <div class="min-w-0">
          <AdminModuleSection
            v-if="selectedModule"
            :key="selectedModule.uuid"
            :board-uuid="boardUuid"
            :module="selectedModule"
            :can-edit-module="moduleCanEdit(selectedModule)"
            :can-delete-module="moduleCanDelete(selectedModule)"
            :can-manage-tasks="moduleCanManageTasks(selectedModule)"
            @delete-module="onModuleDeleted"
            @changed="refresh"
          />
          <EmptyState
            v-else
            :title="requestedModuleUuid ? t('boards.selectedModuleUnavailable') : t('studio.boardPage.selectModuleTitle')"
            :description="t('studio.boardPage.selectModuleBody')"
          />
        </div>
      </div>

      <!-- Reviews: queue → readable evidence → confirmed verdict. -->
      <ReviewSubmissionsPanel
        v-else-if="activeSection === 'reviews'"
        :board-uuid="boardUuid"
        :modules="modules"
        :permissions="permissions"
        :can-review="canReviewAnySubmissions"
      />

      <!-- Access: registration and join codes. Staff, audiences and audit stay on the staff page. -->
      <div v-else-if="activeSection === 'access'" class="space-y-6">
        <section v-if="canEditBoard" class="space-y-3" aria-labelledby="studio-access-heading">
          <h2 id="studio-access-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('navigation.registration') }}
          </h2>
          <p class="max-w-3xl text-sm text-muted-foreground">
            {{ t('studio.boardPage.registrationBody', { mode: accessModeLabel(board.accessMode, t) }) }}
          </p>
          <JoinCodePanel :board-uuid="boardUuid" />
          <div class="space-y-2">
            <Button variant="ghost" size="sm" class="legacy-invite-toggle" @click="legacyInviteOpen = !legacyInviteOpen">
              {{ legacyInviteOpen ? t('studio.boardPage.hideLegacy') : t('studio.boardPage.showLegacy') }}
            </Button>
            <InviteCodePanel v-if="legacyInviteOpen" :board-uuid="boardUuid" />
          </div>
        </section>
        <section v-if="canOpenStaff" class="space-y-2" aria-labelledby="studio-staff-heading">
          <h2 id="studio-staff-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('studio.boardPage.staffHeading') }}
          </h2>
          <p class="max-w-3xl text-sm text-muted-foreground">
            {{ t('studio.boardPage.staffBody') }}
          </p>
          <Button as-child variant="outline" size="sm">
            <RouterLink :to="`/boards/${boardUuid}/staff`">{{ t('studio.boardPage.openStaffAccess') }}</RouterLink>
          </Button>
        </section>
        <EmptyState
          v-if="!canEditBoard && !canOpenStaff"
          :title="t('studio.boardPage.noAccessMgmtTitle')"
          :description="t('studio.boardPage.noAccessMgmtBody')"
        />
      </div>

      <!-- Settings: board metadata, access mode, lifecycle and destructive actions. -->
      <div v-else-if="activeSection === 'settings'" class="space-y-6">
        <Alert v-if="board.accessMode === 'LEGACY'" class="rounded-none border-status-attention-border bg-status-attention-surface">
          <AlertTitle>{{ t('boards.accessMode.legacy') }}</AlertTitle>
          <AlertDescription>
            {{ board.visibility === 'PUBLIC' ? t('studio.boardPage.discoveryPublic') : t('studio.boardPage.discoveryRestricted') }}
            {{ board.registrationMode === 'OPEN' ? t('studio.boardPage.registrationOpen') : board.registrationMode === 'CLOSED' ? t('studio.boardPage.registrationClosed') : t('studio.boardPage.registrationInvite') }}
            {{ t('studio.boardPage.legacyReviewLead') }} <strong>{{ t('studio.boardPage.editBoard') }}</strong>
            {{ t('studio.boardPage.legacyReviewTail') }}
          </AlertDescription>
        </Alert>
        <Alert v-if="board.rating.visibility === 'HIDDEN'" class="rounded-none border-status-attention-border bg-status-attention-surface">
          <AlertTitle>{{ t('studio.boardPage.ratingHiddenTitle') }}</AlertTitle>
          <AlertDescription>{{ t('studio.boardPage.ratingHiddenBody') }}</AlertDescription>
        </Alert>

        <div class="flex flex-wrap items-center gap-2 border border-border px-4 py-3" data-slot="board-info">
          <StatusPill :status="board.status" />
          <span class="text-xs text-muted-foreground">
            {{ t('studio.boardPage.ratingSummary', {
              mode: accessModeLabel(board.accessMode, t),
              rating: board.rating.visibility === 'HIDDEN' ? t('studio.boardPage.ratingHiddenShort') : t('studio.boardPage.ratingPublicShort'),
            }) }}
          </span>
        </div>

        <section v-if="canEditBoard" class="space-y-2" aria-labelledby="studio-board-settings-heading">
          <h2 id="studio-board-settings-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {{ t('studio.boardPage.boardDetails') }}
          </h2>
          <p class="max-w-3xl text-sm text-muted-foreground">
            {{ t('studio.boardPage.boardDetailsBody') }}
          </p>
          <Button as-child variant="outline" size="sm">
            <RouterLink :to="boardSettingsPath">{{ t('studio.boardPage.editBoard') }}</RouterLink>
          </Button>
        </section>

        <section
          v-if="canPublish || canDeleteBoard"
          class="border border-border"
          data-slot="lifecycle-disclosure"
          aria-labelledby="lifecycle-heading"
        >
          <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 id="lifecycle-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {{ t('navigation.lifecycle') }}
            </h2>
            <Button
              variant="ghost"
              size="sm"
              :aria-expanded="lifecycleOpen"
              :aria-controls="lifecycleOpen ? 'lifecycle-body' : undefined"
              :aria-label="lifecycleOpen ? t('studio.boardPage.hideLifecycleAria') : t('studio.boardPage.showLifecycleAria')"
              @click="lifecycleOpen = !lifecycleOpen"
            >
              {{ lifecycleOpen ? t('studio.boardPage.hide') : t('studio.boardPage.show') }}
            </Button>
          </div>
          <div v-if="lifecycleOpen" id="lifecycle-body" class="flex flex-wrap items-center gap-2 px-4 py-4">
            <Button
              v-if="canPublish && board.status !== 'ARCHIVED' && board.status !== 'ACTIVE'"
              :disabled="actionPending || modules.length === 0"
              @click="summarizeForPublish"
            >
              {{ actionPending ? t('common.working') : t('studio.boardPage.publishAction') }}
            </Button>
            <Button
              v-if="canPublish && board.status === 'SCHEDULED'"
              variant="outline"
              :disabled="actionPending"
              @click="runAction('UNPUBLISH')"
            >
              {{ t('studio.boardPage.unpublishAction') }}
            </Button>
            <Button
              v-if="canDeleteBoard && board.status !== 'ARCHIVED'"
              variant="outline"
              :disabled="actionPending"
              @click="archiveOpen = true"
            >
              {{ t('studio.boardPage.archive') }}
            </Button>
            <Button
              v-if="canDeleteBoard"
              variant="outline"
              :disabled="actionPending"
              @click="deleteBoardOpen = true"
            >
              {{ t('studio.boardPage.deleteBoard') }}
            </Button>
            <p v-if="modules.length === 0" class="text-xs text-muted-foreground">
              {{ t('studio.boardPage.publishNeedsModule') }}
            </p>
            <p class="text-xs text-muted-foreground">
              {{ t('studio.boardPage.deleteOwnerNote') }}
            </p>
          </div>
        </section>
      </div>

      <ConfirmDialog
        :open="publishOpen"
        :title="t('studio.boardPage.publishTitle')"
        :description="publishSummary.length === 0 ? t('studio.boardPage.publishBodyEmpty') : t('studio.boardPage.publishBody')"
        :confirm-label="actionPending ? t('studio.boardPage.publishing') : t('studio.boardPage.publishConfirm')"
        :pending="actionPending || publishLoading"
        @update:open="(open) => (publishOpen = open)"
        @confirm="confirmPublish"
      >
        <div class="space-y-2 text-sm">
          <p v-if="publishLoading" class="text-muted-foreground">{{ t('studio.boardPage.collecting') }}</p>
          <ErrorAlert v-else-if="publishError" :error="publishError" :title="t('studio.boardPage.summarizeFailed')" />
          <ul v-else class="space-y-1">
            <li v-for="row in publishSummary" :key="row.uuid" class="flex flex-wrap items-baseline gap-x-3 border-b border-border pb-1">
              <span class="font-medium">{{ row.name }}</span>
              <span class="text-xs text-muted-foreground">{{ row.types }}</span>
              <span class="text-xs text-muted-foreground">{{ t('studio.taskList.totalTasks', { count: row.tasks }, row.tasks) }}</span>
              <span v-if="!row.enabled" class="text-xs text-status-warning-ink">{{ t('studio.boardPage.disabled') }}</span>
            </li>
          </ul>
          <p class="text-xs text-muted-foreground">
            {{ t('studio.boardPage.staffPreviewNote') }}
          </p>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        :open="Boolean(deleteModule)"
        :title="t('studio.boardPage.deleteModuleTitle')"
        :description="t('studio.boardPage.deleteModuleBody', { name: deleteModule?.name ?? t('studio.boardPage.thisModule') })"
        :confirm-label="t('studio.boardPage.deleteModuleConfirm')"
        destructive
        :pending="deleteModulePending"
        @update:open="(open) => { if (!open) deleteModule = null }"
        @confirm="removeModule"
      />
      <ErrorAlert v-if="deleteModuleError" :error="deleteModuleError" :title="t('studio.boardPage.deleteModuleFailed')" class="mt-4" />

      <ConfirmDialog
        v-model:open="archiveOpen"
        :title="t('studio.boardPage.archiveTitle')"
        :description="t('studio.boardPage.archiveBody')"
        :confirm-label="t('studio.boardPage.archiveConfirm')"
        destructive
        :pending="actionPending"
        @confirm="runAction('ARCHIVE')"
      />
      <ConfirmDialog
        v-model:open="deleteBoardOpen"
        :title="t('studio.boardPage.deleteBoardTitle')"
        :description="t('studio.boardPage.deleteBoardBody')"
        :confirm-label="t('studio.boardPage.deleteBoardConfirm')"
        destructive
        :pending="actionPending"
        :typed-name="board.slug"
        @confirm="removeBoard"
      />
    </template>
  </PageContainer>
</template>

<style scoped>
/*
 * Master-detail inside the page workspace container. The module picker is a
 * compact select below 1024px and a 220px rail above it, so the task table keeps
 * the remaining width and never forces document overflow. The rail wraps long
 * module names instead of clipping them.
 */
.studio-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.studio-content > * {
  min-width: 0;
}

.studio-module-select {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.studio-modules {
  display: none;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.studio-module-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.studio-module-list > li {
  min-width: 0;
}

.studio-module-option {
  display: block;
  width: 100%;
  max-width: 100%;
  min-height: 40px;
  border: 1px solid transparent;
  padding: 6px 8px;
  color: var(--muted-foreground);
}

.studio-module-option:hover {
  color: var(--foreground);
}

.studio-module-option:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.studio-module-option--current {
  border-color: var(--ring);
  background: var(--muted);
  color: var(--foreground);
}

@media (min-width: 1024px) {
  .studio-content {
    grid-template-columns: 220px minmax(0, 1fr);
  }

  .studio-module-select {
    display: none;
  }

  .studio-modules {
    display: flex;
  }
}
</style>
