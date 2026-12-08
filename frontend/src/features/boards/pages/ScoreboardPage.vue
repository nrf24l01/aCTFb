<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ScoreboardTable from '@/features/boards/components/ScoreboardTable.vue'
import { participationLabel } from '@/features/boards/accessMode'
import { findOwnRow, filterScoreboardItems } from '@/features/boards/scoreboard/ranking'
import { useScoreboard } from '@/features/boards/scoreboard/useScoreboard'
import { errorMessage } from '@/shared/api/errors'
import { formatDateTime, plural } from '@/shared/lib/format'

const route = useRoute()
const boardUuid = computed(() => String(route.params.boardUuid))

const {
  board,
  items,
  updatedAt,
  ownEntry,
  ownError,
  loading,
  refreshing,
  error,
  hidden,
  boardUnavailable,
  signedOut,
  notJoined,
  refresh,
} = useScoreboard({ boardUuid })

const searchQuery = ref('')

// A board switch is a new scope: never carry one board's search into another.
watch(boardUuid, () => {
  searchQuery.value = ''
})

const searchActive = computed(() => searchQuery.value.trim() !== '')
// Search is local to the authorized response and only removes rows; the
// server's order and canonical place values are preserved.
const visibleItems = computed(() => filterScoreboardItems(items.value, searchQuery.value))
const ownRanked = computed(() => findOwnRow(items.value, ownEntry.value))
const ownVisible = computed(() => findOwnRow(visibleItems.value, ownEntry.value))
// The own entry is authoritative, but a zero-score row that the server did not
// return in the ranking is not ranked yet; its fallback place is not shown.
const ownNotRanked = computed(
  () => Boolean(ownEntry.value) && !ownRanked.value && (ownEntry.value?.score ?? 0) <= 0,
)
const countLabel = computed(() => {
  const total = items.value.length
  if (total === 0) return ''
  const noun = board.value?.participationMode === 'TEAM' ? 'team' : 'participant'
  return searchActive.value
    ? `${visibleItems.value.length} of ${plural(total, noun)}`
    : plural(total, noun)
})
const canUpdate = computed(
  () => board.value !== null && !loading.value && !hidden.value && !boardUnavailable.value && !signedOut.value,
)
const searchEmptyTitle = computed(() => `No participant matches “${searchQuery.value.trim()}”`)
</script>

<template>
  <PageContainer fluid>
    <div class="mb-4 text-sm">
      <RouterLink
        :to="`/boards/${boardUuid}`"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ board?.name ?? 'Board' }}
      </RouterLink>
    </div>

    <PageHeader title="Scoreboard">
      <template #description>
        <span v-if="board">
          {{ board.name }} · {{ participationLabel(board.participationMode) }} ranking
        </span>
        <span v-else>Ranking published by the organizer</span>
      </template>
      <template #actions>
        <Button v-if="canUpdate" variant="outline" :disabled="refreshing" @click="refresh">
          {{ refreshing ? 'Updating…' : 'Update' }}
        </Button>
      </template>
    </PageHeader>

    <LoadingState v-if="loading" :rows="6" />

    <EmptyState
      v-else-if="boardUnavailable"
      title="This scoreboard is not available"
      description="The board is missing, or your account has no access to it. Open the board from its link or ask the organizer for access."
    />

    <EmptyState
      v-else-if="signedOut"
      title="Sign in to see the scoreboard"
      description="The ranking is only published to signed-in participants of this board."
    >
      <Button as-child>
        <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }">Sign in</RouterLink>
      </Button>
    </EmptyState>

    <EmptyState
      v-else-if="hidden"
      title="Rating is hidden"
      description="The organizer hides scores and places for this board. Accepted answers are still recorded, but the server publishes no ranking."
    />

    <ErrorAlert
      v-else-if="error && items.length === 0"
      :error="error"
      title="Could not load the scoreboard"
    >
      <Button variant="ghost" class="mt-2" @click="refresh">Retry</Button>
    </ErrorAlert>

    <template v-else-if="board">
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Input
          v-if="items.length > 0"
          v-model="searchQuery"
          type="search"
          class="min-h-11 w-full max-w-xs bg-card"
          aria-label="Search participants by name"
          placeholder="Search participants"
        />
        <p
          v-if="countLabel"
          class="text-xs text-muted-foreground"
          data-slot="ranking-count"
          aria-live="polite"
        >
          {{ countLabel }}
        </p>
        <p
          v-if="updatedAt"
          class="text-xs text-muted-foreground sm:ml-auto"
          data-slot="ranking-updated"
        >
          Updated {{ formatDateTime(updatedAt) }}
        </p>
      </div>

      <ErrorAlert
        v-if="error"
        :error="error"
        title="Could not update the ranking"
        class="mb-3"
      >
        <p class="mt-1 text-xs text-muted-foreground">
          Showing the last successful ranking from {{ formatDateTime(updatedAt) }}.
        </p>
        <Button variant="ghost" class="mt-2" @click="refresh">Retry update</Button>
      </ErrorAlert>

      <div
        v-if="notJoined || ownError || ownNotRanked || (ownEntry && !ownVisible)"
        class="mb-3 space-y-1 text-sm"
        data-slot="own-standing"
      >
        <p v-if="notJoined && board.preview" class="text-muted-foreground">
          This is a staff preview, so the ranking is shown without your own participant place.
        </p>
        <p v-else-if="notJoined" class="text-muted-foreground">
          You are not participating in this board yet, so the ranking has no row for you.
          <RouterLink
            :to="`/boards/${boardUuid}`"
            class="text-foreground underline decoration-border underline-offset-4"
          >
            Open the board
          </RouterLink>
          for its participation details.
        </p>
        <p v-else-if="ownError" class="text-muted-foreground">
          Your own place could not be loaded: {{ errorMessage(ownError) }}. The ranking below is
          unaffected.
        </p>
        <p v-else-if="ownNotRanked" class="text-muted-foreground">
          You have no accepted score yet, so you are not ranked.
        </p>
        <p v-else-if="ownEntry" data-slot="own-place">
          <span class="font-medium">Your place: {{ ownEntry.place }} · {{ ownEntry.score }} pts</span>
          <span v-if="ownRanked" class="text-muted-foreground"> — hidden by your search</span>
          <span v-else class="text-muted-foreground"> — not in the returned ranking list</span>
        </p>
      </div>

      <EmptyState
        v-if="items.length === 0"
        title="No ranked participants yet"
        description="The ranking appears once participants join and their answers are accepted."
      />
      <EmptyState
        v-else-if="visibleItems.length === 0"
        :title="searchEmptyTitle"
        description="Search only covers the participants in this ranking response."
      >
        <Button variant="ghost" @click="searchQuery = ''">Clear search</Button>
      </EmptyState>
      <ScoreboardTable v-else :items="visibleItems" :own="ownEntry" />
    </template>
  </PageContainer>
</template>
