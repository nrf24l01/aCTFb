<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import JoinBoardDialog from '@/features/boards/components/JoinBoardDialog.vue'
import ModuleCard from '@/features/boards/components/ModuleCard.vue'
import TaskProgress from '@/features/boards/components/TaskProgress.vue'
import TeamPanel from '@/features/teams/components/TeamPanel.vue'
import { participationLabel } from '@/features/boards/accessMode'
import { useBoardOverview } from '@/features/boards/useBoardOverview'
import { plural } from '@/shared/lib/format'
import { renderMarkdown } from '@/shared/lib/markdown'

const route = useRoute()
const boardUuid = computed(() => String(route.params.boardUuid))
const {
  board,
  me,
  modules,
  modulesLoading,
  modulesError,
  loading,
  error,
  permissionsError,
  accessDenied,
  leaving,
  leaveError,
  isAuthenticated,
  canManageBoard,
  canOpenStaff,
  canJoinFromPage,
  scheduleLabel,
  boardTaskProgress,
  standing,
  hasMoreModules,
  load,
  loadMoreModules,
  leave,
  onJoined,
} = useBoardOverview(boardUuid)

const joinOpen = ref(false)
const leaveOpen = ref(false)

function openJoin() {
  joinOpen.value = true
}

async function onJoinedHere() {
  joinOpen.value = false
  await onJoined()
}
</script>

<template>
  <PageContainer>
    <LoadingState v-if="loading" :rows="6" />

    <EmptyState
      v-else-if="accessDenied"
      title="This board requires access"
      description="Sign in and enter the board code from the organizer to continue."
    >
      <div class="space-y-3">
        <template v-if="isAuthenticated">
          <Button @click="openJoin">Join this board</Button>
          <p class="text-xs text-muted-foreground">
            The board is resolved from the code, so you do not need a link. Browsing this page never joins you.
          </p>
        </template>
        <Button v-else as-child>
          <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }">Sign in to join</RouterLink>
        </Button>
      </div>
    </EmptyState>

    <ErrorAlert v-else-if="error" :error="error" title="Could not load board">
      <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>

    <template v-else-if="board">
      <PageHeader :title="board.name">
        <template v-if="board.description" #description>
          <!-- Sanitised by renderMarkdown; description-only, same subtitle slot. -->
          <div class="markdown-body markdown-body-inline" v-html="renderMarkdown(board.description)" />
        </template>
        <template #actions>
          <Button v-if="canManageBoard" as-child variant="outline">
            <RouterLink :to="`/admin/boards/${board.uuid}`">Manage board</RouterLink>
          </Button>
          <Button v-if="canOpenStaff" as-child variant="outline">
            <RouterLink :to="`/boards/${board.uuid}/staff`">Staff &amp; access</RouterLink>
          </Button>
          <Button v-if="board.rating.visibility === 'PUBLIC'" as-child variant="outline">
            <RouterLink :to="`/boards/${board.uuid}/scoreboard`">Scoreboard</RouterLink>
          </Button>
        </template>
      </PageHeader>

      <!-- Lifecycle, membership and own standing in one compact line. -->
      <div
        class="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground"
        data-slot="board-meta"
      >
        <StatusPill v-if="board.status !== 'ACTIVE'" :status="board.status" />
        <span v-if="scheduleLabel">{{ scheduleLabel }}</span>
        <span>{{ plural(board.modulesCount, 'module') }}</span>
        <span v-if="board.participationMode === 'TEAM'">{{ participationLabel(board.participationMode) }}</span>
        <template v-if="isAuthenticated">
          <Badge v-if="me?.joined" variant="secondary" class="rounded-none">Joined</Badge>
          <span v-if="standing" data-slot="board-standing">{{ standing }}</span>
          <Button v-if="canJoinFromPage" @click="openJoin">Join this board</Button>
        </template>
      </div>

      <Alert v-if="board.rating.visibility === 'HIDDEN'" class="mb-6 rounded-none border-border bg-card">
        <AlertTitle>Rating is hidden</AlertTitle>
        <AlertDescription>The organizer hides the scoreboard and places. Scores are still recorded.</AlertDescription>
      </Alert>

      <Alert v-if="permissionsError" class="mb-6 rounded-none border-border bg-card">
        <AlertTitle>Staff controls unavailable</AlertTitle>
        <AlertDescription>
          The scoped permission endpoint did not answer, so owner/editor controls are hidden. Board content below is real.
        </AlertDescription>
      </Alert>

      <section
        class="workspace-cards workspace-cards--board"
        data-slot="board-modules"
        aria-labelledby="modules-heading"
      >
        <h2 id="modules-heading" class="mb-3 text-base font-semibold">Modules</h2>

        <div v-if="boardTaskProgress" class="mb-3 max-w-96" data-slot="board-task-progress">
          <p class="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground" aria-hidden="true">
            Task progress
          </p>
          <TaskProgress
            :solved-tasks="boardTaskProgress.solvedTasks"
            :total-tasks="boardTaskProgress.totalTasks"
            label="Task progress"
            compact
          />
        </div>

        <p
          v-if="!isAuthenticated"
          class="border border-dashed border-border px-4 py-6 text-sm text-muted-foreground"
        >
          Sign in to see this board's modules and submit answers.
        </p>
        <p
          v-else-if="modules.length === 0"
          class="border border-dashed border-border px-4 py-6 text-sm text-muted-foreground"
        >
          {{
            canJoinFromPage
              ? 'Join this board to see its modules.'
              : 'No modules are available yet. The organizer may still be preparing this board.'
          }}
        </p>
        <template v-else>
          <div class="workspace-card-grid board-module-grid gap-2">
            <ModuleCard v-for="module in modules" :key="module.uuid" :module="module" />
          </div>
          <Button
            v-if="hasMoreModules"
            variant="outline"
            class="mt-3"
            :disabled="modulesLoading"
            @click="loadMoreModules"
          >
            {{ modulesLoading ? 'Loading…' : 'Load more' }}
          </Button>
          <ErrorAlert v-if="modulesError" :error="modulesError" title="Could not load more modules" class="mt-3">
            <Button variant="ghost" class="mt-2" @click="loadMoreModules">Retry</Button>
          </ErrorAlert>
        </template>
      </section>

      <!-- Anchor for the participant header's contextual Team navigation. -->
      <div v-if="board.participationMode === 'TEAM' && me?.joined" id="team" class="mt-8 scroll-mt-20">
        <TeamPanel :board-uuid="board.uuid" />
      </div>

      <section v-if="me?.joined" class="mt-8 border-t border-border pt-4" aria-labelledby="board-actions-heading">
        <h2 id="board-actions-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Board actions
        </h2>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="outline" :disabled="leaving" @click="leaveOpen = true">Leave board</Button>
        </div>
        <ErrorAlert v-if="leaveError" :error="leaveError" title="Could not leave board" class="mt-3" />
      </section>

      <ConfirmDialog
        v-model:open="leaveOpen"
        title="Leave board"
        description="Leaving removes your participant row. The server refuses if you already submitted anything, so score history is never silently destroyed."
        confirm-label="Leave board"
        destructive
        :pending="leaving"
        @confirm="leave"
      />
    </template>

    <JoinBoardDialog v-model:open="joinOpen" :board-uuid="boardUuid" @joined="onJoinedHere" />
  </PageContainer>
</template>

<style scoped>
/*
 * The module selector is the board's dominant content and owns the full content
 * width, so it takes a third track where the shared two-column board grid would
 * leave very wide rows. Server order is preserved; only the number of tracks
 * changes with the available container width.
 */
.board-module-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.5rem;
}

.board-module-grid > * {
  min-width: 0;
}

@container board-modules (min-width: 640px) {
  .board-module-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container board-modules (min-width: 1120px) {
  .board-module-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
