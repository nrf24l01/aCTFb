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
import ScoreboardMatrix from '@/features/boards/components/ScoreboardMatrix.vue'
import ScoreboardTable from '@/features/boards/components/ScoreboardTable.vue'
import { participationLabel } from '@/features/boards/accessMode'
import {
  filterMatrixRows,
  findOwnMatrixRow,
} from '@/features/boards/scoreboard/matrix'
import { findOwnRow, filterScoreboardItems } from '@/features/boards/scoreboard/ranking'
import { useScoreboard } from '@/features/boards/scoreboard/useScoreboard'
import { useScoreboardMatrix } from '@/features/boards/scoreboard/useScoreboardMatrix'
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

type ScoreboardView = 'ranking' | 'matrix'

/**
 * Wide screens open on the matrix because it carries the same canonical ranking
 * plus the per-task columns. Smaller screens open on the ranking: a matrix is
 * opt-in there and then scrolls inside its own named region instead of the
 * document.
 */
const view = ref<ScoreboardView>('ranking')

// The matrix is only requested for its own view and only while the board is
// readable; a hidden rating, a denial or a signed-out reader never requests it.
const matrixEnabled = computed(
  () =>
    view.value === 'matrix' &&
    board.value !== null &&
    !hidden.value &&
    !boardUnavailable.value &&
    !signedOut.value,
)

const {
  matrix,
  loading: matrixLoading,
  refreshing: matrixRefreshing,
  error: matrixError,
  hidden: matrixHidden,
  forbidden: matrixForbidden,
  signedOut: matrixSignedOut,
  refresh: refreshMatrix,
  setRowOffset,
  setColumnOffset,
} = useScoreboardMatrix({ boardUuid, enabled: matrixEnabled })

// The rating can be hidden after this page loaded; the matrix gate is the same
// server gate, so either answer hides every score surface. A 401 from either
// request is the same lost session, so it drives the one sign-in state.
const ratingHidden = computed(() => hidden.value || matrixHidden.value)
const sessionLost = computed(() => signedOut.value || matrixSignedOut.value)

/**
 * The matrix is the selected view, but it is only rendered when the server
 * actually returned participant-readable columns. A caller without live
 * participant eligibility (staff preview, revoked group, never joined) keeps
 * the canonical ranking and gets an honest note instead of an empty grid.
 */
const matrixFellBack = computed(
  () => view.value === 'matrix' && !matrixLoading.value && matrix.value !== null && matrix.value.columnsTotal === 0,
)
const showMatrix = computed(
  () =>
    view.value === 'matrix' &&
    !ratingHidden.value &&
    !sessionLost.value &&
    !boardUnavailable.value &&
    !matrixForbidden.value &&
    !matrixFellBack.value,
)
const showViewSwitch = computed(
  () => board.value !== null && !ratingHidden.value && !boardUnavailable.value && !sessionLost.value,
)

const searchQuery = ref('')

// A board or view switch is a new scope: never carry one list's search into
// another.
watch(boardUuid, () => {
  searchQuery.value = ''
})
watch(view, () => {
  searchQuery.value = ''
})

const searchActive = computed(() => searchQuery.value.trim() !== '')

// Ranking search is local to the authorized response and only removes rows; the
// server's order and canonical place values are preserved.
const visibleItems = computed(() => filterScoreboardItems(items.value, searchQuery.value))
const ownRanked = computed(() => findOwnRow(items.value, ownEntry.value))
const ownVisible = computed(() => findOwnRow(visibleItems.value, ownEntry.value))

const matrixRows = computed(() => matrix.value?.items ?? [])
const matrixVisibleRows = computed(() => filterMatrixRows(matrixRows.value, searchQuery.value))
const ownMatrixRow = computed(() => findOwnMatrixRow(matrixRows.value, ownEntry.value?.subject))
const ownMatrixVisible = computed(() =>
  findOwnMatrixRow(matrixVisibleRows.value, ownEntry.value?.subject),
)

// The own entry is authoritative, but a zero-score row that the server did not
// return in the ranking is not ranked yet; its fallback place is not shown.
const ownNotRanked = computed(
  () => Boolean(ownEntry.value) && !ownRanked.value && (ownEntry.value?.score ?? 0) <= 0,
)
const ownPresent = computed(() =>
  showMatrix.value ? ownMatrixRow.value !== null : ownRanked.value !== null,
)
const ownFilteredOut = computed(() =>
  showMatrix.value
    ? ownMatrixRow.value !== null && ownMatrixVisible.value === null
    : ownRanked.value !== null && ownVisible.value === null,
)

const countLabel = computed(() => {
  const total = items.value.length
  if (total === 0) return ''
  const noun = board.value?.participationMode === 'TEAM' ? 'team' : 'participant'
  return searchActive.value
    ? `${visibleItems.value.length} of ${plural(total, noun)}`
    : plural(total, noun)
})

const showSearch = computed(() =>
  showMatrix.value ? matrix.value !== null && matrixRows.value.length > 0 : items.value.length > 0,
)

const activeUpdatedAt = computed(() =>
  showMatrix.value ? (matrix.value?.updatedAt ?? null) : updatedAt.value,
)

const updating = computed(() => (showMatrix.value ? matrixRefreshing.value : refreshing.value))
const canUpdate = computed(
  () =>
    board.value !== null &&
    !loading.value &&
    !ratingHidden.value &&
    !boardUnavailable.value &&
    !sessionLost.value,
)

const fallbackNote = computed(() => {
  if (view.value !== 'matrix' || showMatrix.value || matrixLoading.value) return ''
  if (matrixForbidden.value) {
    return 'The matrix is not available for your account. Showing the board ranking instead.'
  }
  if (matrixFellBack.value) {
    return 'The matrix is not available because no tasks are readable for you on this board. Showing the board ranking instead.'
  }
  return ''
})

const searchEmptyTitle = computed(() => `No participant matches “${searchQuery.value.trim()}”`)

function update() {
  return showMatrix.value ? refreshMatrix() : refresh()
}
</script>

<template>
  <PageContainer fluid>
    <!-- Fix A: breadcrumb, title, actions, controls and ranking table share
         one centered bounded container with matching left edges. The matrix
         view remains fluid and is rendered outside this wrapper. -->
    <div :class="view === 'ranking' ? 'mx-auto w-full max-w-[1140px]' : ''">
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
          {{ board.name }} · Board {{ showMatrix ? 'matrix' : 'ranking' }} ·
          {{ participationLabel(board.participationMode) }}
        </span>
        <span v-else>Ranking published by the organizer</span>
      </template>
      <template #actions>
        <Button v-if="canUpdate" variant="outline" :disabled="updating" @click="update">
          {{ updating ? 'Updating…' : 'Update' }}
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
      v-else-if="sessionLost"
      title="Sign in to see the scoreboard"
      description="The ranking is only published to signed-in participants of this board."
    >
      <Button as-child>
        <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }">Sign in</RouterLink>
      </Button>
    </EmptyState>

    <EmptyState
      v-else-if="ratingHidden"
      title="Rating is hidden"
      description="The organizer hides scores and places for this board. Accepted answers are still recorded, but the server publishes no ranking."
    />

    <ErrorAlert
      v-else-if="board === null && error"
      :error="error"
      title="Could not load the scoreboard"
    >
      <Button variant="ghost" class="mt-2" @click="refresh">Retry</Button>
    </ErrorAlert>

    <template v-else-if="board">
        <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div
            v-if="showViewSwitch"
            class="flex items-center gap-1"
            role="group"
            aria-label="Scoreboard view"
            data-slot="scoreboard-view-switch"
          >
            <Button
              variant="ghost"
              size="sm"
              :aria-pressed="view === 'ranking'"
              :class="view === 'ranking' ? 'bg-muted text-foreground' : ''"
              @click="view = 'ranking'"
            >
              Ranking
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :aria-pressed="view === 'matrix'"
              :class="view === 'matrix' ? 'bg-muted text-foreground' : ''"
              @click="view = 'matrix'"
            >
              Matrix
            </Button>
          </div>

          <Input
            v-if="showSearch"
            v-model="searchQuery"
            type="search"
            class="min-h-11 w-full max-w-xs bg-card"
            aria-label="Search participants by name"
            placeholder="Search participants"
          />
          <p
            v-if="countLabel && !showMatrix"
            class="text-xs text-muted-foreground"
            data-slot="ranking-count"
            aria-live="polite"
          >
            {{ countLabel }}
          </p>
          <p
            v-if="activeUpdatedAt"
            class="text-xs text-muted-foreground sm:ml-auto"
            data-slot="ranking-updated"
          >
            Updated {{ formatDateTime(activeUpdatedAt) }}
          </p>
        </div>

        <ErrorAlert
          v-if="!showMatrix && error && items.length > 0"
          :error="error"
          title="Could not update the ranking"
          class="mb-3"
        >
          <p class="mt-1 text-xs text-muted-foreground">
            Showing the last successful ranking from {{ formatDateTime(updatedAt) }}.
          </p>
          <Button variant="ghost" class="mt-2" @click="refresh">Retry update</Button>
        </ErrorAlert>

        <p v-if="fallbackNote" class="mb-3 text-sm text-muted-foreground" data-slot="matrix-fallback">
          {{ fallbackNote }}
        </p>

        <div
          v-if="notJoined || ownError || ownNotRanked || (ownEntry && (!ownPresent || ownFilteredOut))"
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
            <span v-if="ownFilteredOut" class="text-muted-foreground"> — hidden by your search</span>
            <span v-else-if="!ownPresent" class="text-muted-foreground">
              — {{ showMatrix ? 'not in the returned matrix page' : 'not in the returned ranking list' }}
            </span>
          </p>
        </div>

        <template v-if="!showMatrix">
          <ErrorAlert
            v-if="error && items.length === 0"
            :error="error"
            title="Could not load the scoreboard"
          >
            <Button variant="ghost" class="mt-2" @click="refresh">Retry</Button>
          </ErrorAlert>

          <EmptyState
            v-else-if="items.length === 0"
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

    </template>
      </div>

      <ScoreboardMatrix
        v-if="showMatrix"
        :matrix="matrix"
        :loading="matrixLoading"
        :refreshing="matrixRefreshing"
        :error="matrixError"
        :own="ownEntry?.subject ?? null"
        :search="searchQuery"
        @retry="refreshMatrix"
        @clear-search="searchQuery = ''"
        @row-page="setRowOffset"
        @column-page="setColumnOffset"
      />
  </PageContainer>
</template>
