<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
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
import { formatDateTime } from '@/shared/lib/format'

const { t } = useI18n()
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
  const team = board.value?.participationMode === 'TEAM'
  if (searchActive.value) {
    return t(
      team ? 'boards.scoreboardPage.countTeamsFiltered' : 'boards.scoreboardPage.countFiltered',
      { shown: visibleItems.value.length, count: total },
      total,
    )
  }
  return t(team ? 'scoreboard.teamCount' : 'scoreboard.participantCount', { count: total }, total)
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
  if (matrixForbidden.value) return t('boards.scoreboardPage.fallbackForbidden')
  if (matrixFellBack.value) return t('boards.scoreboardPage.fallbackNoColumns')
  return ''
})

const searchEmptyTitle = computed(() =>
  t('boards.scoreboardPage.searchEmptyTitle', { query: searchQuery.value.trim() }),
)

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
          {{ board?.name ?? t('boards.board') }}
        </RouterLink>
      </div>

      <PageHeader :title="t('scoreboard.title')">
      <template #description>
        <span v-if="board">
          {{
            t(showMatrix ? 'boards.scoreboardPage.subtitleMatrix' : 'boards.scoreboardPage.subtitleRanking', {
              board: board.name,
              participation: participationLabel(board.participationMode, t),
            })
          }}
        </span>
        <span v-else>{{ t('boards.scoreboardPage.organizer') }}</span>
      </template>
      <template #actions>
        <Button v-if="canUpdate" variant="outline" :disabled="updating" @click="update">
          {{ updating ? t('boards.scoreboardPage.updating') : t('boards.scoreboardPage.update') }}
        </Button>
      </template>
    </PageHeader>

    <LoadingState v-if="loading" :rows="6" />

    <EmptyState
      v-else-if="boardUnavailable"
      :title="t('boards.scoreboardPage.unavailable')"
      :description="t('boards.scoreboardPage.unavailableBody')"
    />

    <EmptyState
      v-else-if="sessionLost"
      :title="t('boards.scoreboardPage.signIn')"
      :description="t('boards.scoreboardPage.signInBody')"
    >
      <Button as-child>
        <RouterLink :to="{ name: 'sign-in', query: { redirect: route.fullPath } }">{{ t('auth.signIn') }}</RouterLink>
      </Button>
    </EmptyState>

    <EmptyState
      v-else-if="ratingHidden"
      :title="t('boards.ratingHidden')"
      :description="t('boards.scoreboardPage.hiddenBody')"
    />

    <ErrorAlert
      v-else-if="board === null && error"
      :error="error"
      :title="t('boards.scoreboardPage.loadFailed')"
    >
      <Button variant="ghost" class="mt-2" @click="refresh">{{ t('common.retry') }}</Button>
    </ErrorAlert>

    <template v-else-if="board">
        <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div
            v-if="showViewSwitch"
            class="flex items-center gap-1"
            role="group"
            :aria-label="t('boards.scoreboardPage.viewSwitch')"
            data-slot="scoreboard-view-switch"
          >
            <Button
              variant="ghost"
              size="sm"
              :aria-pressed="view === 'ranking'"
              :class="view === 'ranking' ? 'bg-muted text-foreground' : ''"
              @click="view = 'ranking'"
            >
              {{ t('scoreboard.ranking') }}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :aria-pressed="view === 'matrix'"
              :class="view === 'matrix' ? 'bg-muted text-foreground' : ''"
              @click="view = 'matrix'"
            >
              {{ t('scoreboard.matrix') }}
            </Button>
          </div>

          <Input
            v-if="showSearch"
            v-model="searchQuery"
            type="search"
            class="min-h-11 w-full max-w-xs bg-card"
            :aria-label="t('boards.scoreboardPage.searchLabel')"
            :placeholder="t('boards.scoreboardPage.searchPlaceholder')"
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
            {{ t('boards.scoreboardPage.updated', { date: formatDateTime(activeUpdatedAt) }) }}
          </p>
        </div>

        <ErrorAlert
          v-if="!showMatrix && error && items.length > 0"
          :error="error"
          :title="t('boards.scoreboardPage.updateFailed')"
          class="mb-3"
        >
          <p class="mt-1 text-xs text-muted-foreground">
            {{ t('boards.scoreboardPage.stale', { date: formatDateTime(updatedAt) }) }}
          </p>
          <Button variant="ghost" class="mt-2" @click="refresh">{{ t('boards.scoreboardPage.retryUpdate') }}</Button>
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
            {{ t('boards.scoreboardPage.previewNote') }}
          </p>
          <p v-else-if="notJoined" class="text-muted-foreground">
            {{ t('boards.scoreboardPage.notJoined') }}
            <RouterLink
              :to="`/boards/${boardUuid}`"
              class="text-foreground underline decoration-border underline-offset-4"
            >
              {{ t('boards.scoreboardPage.openBoard') }}
            </RouterLink>
            {{ t('boards.scoreboardPage.notJoinedTail') }}
          </p>
          <p v-else-if="ownError" class="text-muted-foreground">
            {{ t('boards.scoreboardPage.ownError', { error: errorMessage(ownError) }) }}
          </p>
          <p v-else-if="ownNotRanked" class="text-muted-foreground">
            {{ t('boards.scoreboardPage.ownNotRanked') }}
          </p>
          <p v-else-if="ownEntry" data-slot="own-place">
            <span class="font-medium">{{ t('boards.scoreboardPage.ownPlace', { place: ownEntry.place, score: ownEntry.score }) }}</span>
            <span v-if="ownFilteredOut" class="text-muted-foreground">{{ ' ' + t('boards.scoreboardPage.hiddenBySearch') }}</span>
            <span v-else-if="!ownPresent" class="text-muted-foreground">
              {{ ' ' + (showMatrix ? t('boards.scoreboardPage.notInMatrix') : t('boards.scoreboardPage.notInRanking')) }}
            </span>
          </p>
        </div>

        <template v-if="!showMatrix">
          <ErrorAlert
            v-if="error && items.length === 0"
            :error="error"
            :title="t('boards.scoreboardPage.loadFailed')"
          >
            <Button variant="ghost" class="mt-2" @click="refresh">{{ t('common.retry') }}</Button>
          </ErrorAlert>

          <EmptyState
            v-else-if="items.length === 0"
            :title="t('boards.scoreboardPage.emptyTitle')"
            :description="t('boards.scoreboardPage.emptyBody')"
          />
          <EmptyState
            v-else-if="visibleItems.length === 0"
            :title="searchEmptyTitle"
            :description="t('boards.scoreboardPage.searchEmptyBody')"
          >
            <Button variant="ghost" @click="searchQuery = ''">{{ t('boards.scoreboardPage.clearSearch') }}</Button>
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
