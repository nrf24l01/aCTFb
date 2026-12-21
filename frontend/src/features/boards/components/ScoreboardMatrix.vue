<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CheckIcon, DropletIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import {
  buildMatrixCellIndex,
  buildMatrixFirstBloodIndex,
  filterMatrixRows,
  flattenMatrixGroups,
  groupMatrixColumns,
  matrixAwardedPoints,
  matrixColumnBounds,
  matrixHasFirstBlood,
  matrixRowBounds,
} from '@/features/boards/scoreboard/matrix'
import { isSameSubject } from '@/features/boards/scoreboard/ranking'
import {
  ariaSortFor,
  cycleSort,
  dropMissingTaskSort,
  sortLabel,
  sortMatrixRows,
} from '@/features/boards/scoreboard/sorting'
import type { ScoreboardSort, SortTarget } from '@/features/boards/scoreboard/sorting'
import { formatDateTime } from '@/shared/lib/format'
import type {
  ScoreboardMatrixColumn,
  ScoreboardMatrixResponse,
  ScoreboardMatrixRow,
  ScoreSubject,
} from '@/shared/types/api'

/**
 * The scoreboard matrix, rendered from the additive server projection only.
 *
 * - Row `place`/`score` are the canonical board totals and are never recomputed
 *   from the cells, so ties keep the server's order and no visible-column sum is
 *   presented as a score.
 * - Columns are grouped into contiguous module and category runs, in the
 *   server's column order. A group never carries a module score or module rank.
 * - A solved cell shows a check plus the frozen awarded points; an unsolved cell
 *   shows a dash. There is no pending state because the matrix only reads
 *   accepted submissions.
 * - Sorting is a local view of the loaded page: it never recomputes `place`,
 *   `score` or the own row, ties keep the server's order, and unsolved task cells
 *   always sort last because absence is not zero points.
 * - History, first blood and rank movement are absent while the server reports
 *   `historyAvailable: false`; the note says so instead of drawing a chart.
 */
const props = withDefaults(
  defineProps<{
    matrix: ScoreboardMatrixResponse | null
    loading?: boolean
    refreshing?: boolean
    error?: unknown
    /** The caller's authoritative own subject from `getMyScoreboardEntry`. */
    own?: ScoreSubject | null
    /** Local participant search; only removes rows and never renumbers ranks. */
    search?: string
  }>(),
  { loading: false, refreshing: false, own: null, search: '' },
)

const { t } = useI18n()

const emit = defineEmits<{
  retry: []
  clearSearch: []
  rowPage: [offset: number]
  columnPage: [offset: number]
}>()

const serverColumns = computed(() => props.matrix?.columns ?? [])
const moduleGroups = computed(() => groupMatrixColumns(serverColumns.value))
const categoryGroups = computed(() => moduleGroups.value.flatMap((group) => group.categories))
// Fix B: one ordered list — headers, spans, ordinals and body cells all read
// this, so header order and cell order can never diverge.
const columns = computed(() => flattenMatrixGroups(moduleGroups.value))
const items = computed(() => props.matrix?.items ?? [])
const cellIndex = computed(() => buildMatrixCellIndex(items.value, columns.value))
const firstBloodIndex = computed(() => buildMatrixFirstBloodIndex(items.value, columns.value))

/**
 * RF07: compact is the default representation — 48px task columns with state
 * icons and stable ordinal labels — and detailed restores full titles and
 * awarded scores. Both read the same canonical cell data; only presentation
 * changes.
 */
const density = ref<'compact' | 'detailed'>('compact')
function ordinalFor(index: number): string {
  return String(index + 1).padStart(2, '0')
}

// RF08: jump inside the horizontal scroll container to the first returned
// column of the chosen category group. Sticky header offsets stay in place;
// block:'nearest' avoids vertical jumps for rows already on screen.
function jumpToCategory(groupKey: string) {
  const group = categoryGroups.value.find((entry) => entry.key === groupKey)
  const first = group?.columns[0]
  if (!first) return
  const target = document.getElementById(`matrix-col-${first.taskUuid}`)
  target?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' })
}

/**
 * Local sort of the loaded page. Header activation cycles
 * server order -> natural direction -> opposite -> server order, and a task sort
 * is dropped as soon as its column leaves the returned page so the table can
 * never stay ordered by an invisible key.
 */
const sort = ref<ScoreboardSort | null>(null)

watch(columns, (next) => {
  const nextSort = dropMissingTaskSort(sort.value, next.map((column) => column.taskUuid))
  if (nextSort !== sort.value) sort.value = nextSort
})

const rows = computed(() => filterMatrixRows(items.value, props.search))
const sortedRows = computed(() => sortMatrixRows(rows.value, sort.value, cellIndex.value))
const ownSubject = computed(() => props.own ?? null)
const searchActive = computed(() => props.search.trim() !== '')
const busy = computed(() => props.loading || props.refreshing)
const rowBounds = computed(() => (props.matrix ? matrixRowBounds(props.matrix) : null))
const columnBounds = computed(() => (props.matrix ? matrixColumnBounds(props.matrix) : null))
const columnsEmpty = computed(() => props.matrix !== null && props.matrix.columnsTotal === 0)
const searchEmptyTitle = computed(() =>
  t('scoreboard.searchEmptyTitle', { query: props.search.trim() }),
)

const sortedColumnTitle = computed(() => {
  const active = sort.value
  if (active?.kind !== 'task') return undefined
  return columns.value.find((column) => column.taskUuid === active.taskUuid)?.title
})
const sortScopeNote = computed(() => {
  const label = sortLabel(sort.value, sortedColumnTitle.value, t)
  if (!label) return ''
  const loaded = items.value.length
  const total = props.matrix?.total ?? loaded
  const pageScope =
    total > loaded ? t('scoreboard.sortScopePage', { count: loaded }, loaded) : ''
  return `${t('scoreboard.sortScope', { label })}${pageScope}`
})

function toggleSort(target: SortTarget) {
  sort.value = cycleSort(sort.value, target)
}

function sortTitle(target: SortTarget, label: string): string {
  const next = cycleSort(sort.value, target)
  if (!next) return t('scoreboard.sortTitleServer', { label })
  return t(
    next.direction === 'asc' ? 'scoreboard.sortTitleAsc' : 'scoreboard.sortTitleDesc',
    { label },
  )
}

function sortIndicator(target: SortTarget): string {
  const state = ariaSortFor(sort.value, target)
  if (state === 'ascending') return '▲'
  if (state === 'descending') return '▼'
  return '↕'
}

const rowsStatus = computed(() => {
  const bounds = rowBounds.value
  if (!bounds) return ''
  if (bounds.total === 0) return t('scoreboard.rowsNone')
  if (bounds.from === 1 && bounds.to === bounds.total) {
    return t('scoreboard.participantCount', { count: bounds.total }, bounds.total)
  }
  return t('scoreboard.rowsRange', { from: bounds.from, to: bounds.to, total: bounds.total })
})

const columnsStatus = computed(() => {
  const bounds = columnBounds.value
  if (!bounds) return ''
  if (bounds.total === 0) return t('scoreboard.columnsNone')
  if (bounds.from === 1 && bounds.to === bounds.total) {
    return t('scoreboard.taskColumnCount', { count: bounds.total }, bounds.total)
  }
  return t('scoreboard.columnsRange', { from: bounds.from, to: bounds.to, total: bounds.total })
})

const searchStatus = computed(() => {
  if (!searchActive.value) return ''
  const loaded = items.value.length
  const total = props.matrix?.total ?? loaded
  const pageScope = total > loaded ? t('scoreboard.searchPageOnly') : ''
  return `${t('scoreboard.searchStatus', { shown: rows.value.length, loaded })}${pageScope}`
})

/** Solved/unsolved label that distinguishes awarded from display points. */
function cellLabel(row: ScoreboardMatrixRow, column: ScoreboardMatrixColumn): string {
  const awarded = matrixAwardedPoints(cellIndex.value, row.subject, column.taskUuid)
  if (awarded === null) return t('scoreboard.cellNotSolved', { title: column.title })
  if (matrixHasFirstBlood(firstBloodIndex.value, row.subject, column.taskUuid)) {
    return awarded === column.points
      ? t('scoreboard.cellFirstBlood', { title: column.title, points: awarded })
      : t('scoreboard.cellFirstBloodAwarded', {
          title: column.title,
          awarded,
          points: column.points,
        })
  }
  if (awarded === column.points) {
    return t('scoreboard.cellSolved', { title: column.title, points: awarded })
  }
  return t('scoreboard.cellSolvedAwarded', {
    title: column.title,
    awarded,
    points: column.points,
  })
}

function awarded(row: ScoreboardMatrixRow, column: ScoreboardMatrixColumn): number | null {
  return matrixAwardedPoints(cellIndex.value, row.subject, column.taskUuid)
}

function ownsFirstBlood(row: ScoreboardMatrixRow, column: ScoreboardMatrixColumn): boolean {
  return matrixHasFirstBlood(firstBloodIndex.value, row.subject, column.taskUuid)
}

function isOwn(row: ScoreboardMatrixRow): boolean {
  return isSameSubject(row.subject, ownSubject.value)
}

function previousRows() {
  const applied = props.matrix
  if (!applied) return
  emit('rowPage', Math.max(0, applied.offset - applied.limit))
}

function nextRows() {
  const applied = props.matrix
  if (!applied) return
  emit('rowPage', applied.offset + applied.items.length)
}

function previousColumns() {
  const applied = props.matrix
  if (!applied) return
  emit('columnPage', Math.max(0, applied.columnOffset - applied.columnLimit))
}

function nextColumns() {
  const applied = props.matrix
  if (!applied) return
  emit('columnPage', applied.columnOffset + applied.columns.length)
}
</script>

<template>
  <div data-slot="matrix">
    <LoadingState v-if="loading && !matrix" :rows="8" />

    <div v-else-if="!matrix && error" data-slot="matrix-error">
      <ErrorAlert :error="error" :title="t('scoreboard.loadFailed')">
        <p class="mt-1 text-xs text-muted-foreground">
          {{ t('scoreboard.rankingUnaffected') }}
        </p>
        <Button variant="ghost" class="mt-2" @click="emit('retry')">{{ t('scoreboard.retryMatrix') }}</Button>
      </ErrorAlert>
    </div>

    <div v-else-if="columnsEmpty" data-slot="matrix-empty">
      <EmptyState
        :title="t('scoreboard.emptyColumnsTitle')"
        :description="t('scoreboard.emptyColumnsBody')"
      />
    </div>

    <div v-else-if="!matrix" data-slot="matrix-unavailable">
      <EmptyState
        :title="t('scoreboard.unavailableTitle')"
        :description="t('scoreboard.unavailableBody')"
      />
    </div>

    <template v-else>
      <div v-if="error" data-slot="matrix-stale" class="mb-3">
        <ErrorAlert :error="error" :title="t('scoreboard.refreshFailed')">
          <p class="mt-1 text-xs text-muted-foreground">
            {{ t('scoreboard.stale', { date: formatDateTime(matrix.updatedAt) }) }}
          </p>
          <Button variant="ghost" class="mt-2" @click="emit('retry')">{{ t('scoreboard.retryRefresh') }}</Button>
        </ErrorAlert>
      </div>

      <p
        v-if="sortScopeNote"
        class="mb-2 text-xs text-muted-foreground"
        data-slot="matrix-sort-note"
      >
        {{ sortScopeNote }}
      </p>

      <div v-if="columns.length === 0" data-slot="matrix-empty-page">
        <EmptyState
          :title="t('scoreboard.emptyPageTitle')"
          :description="t('scoreboard.emptyPageBody')"
        />
      </div>
      <div v-else-if="searchActive && rows.length === 0" data-slot="matrix-search-empty">
        <EmptyState
          :title="searchEmptyTitle"
          :description="t('scoreboard.searchEmptyBody', { count: items.length }, items.length)"
        >
          <Button variant="ghost" @click="emit('clearSearch')">{{ t('scoreboard.clearSearch') }}</Button>
        </EmptyState>
      </div>

      <template v-else>
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label class="sr-only" for="matrix-category-jump">{{ t('scoreboard.jumpToCategory') }}</label>
          <select
            id="matrix-category-jump"
            data-slot="matrix-category-jump"
            class="h-9 max-w-[16rem] border border-border bg-background px-2 text-sm"
            @change="jumpToCategory(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"
          >
            <option value="">{{ t('scoreboard.jumpToCategoryOption') }}</option>
            <option v-for="group in categoryGroups" :key="group.key" :value="group.key">
              {{ group.category || t('boards.uncategorized') }} · {{ group.columns[0]?.moduleName ?? '' }}
            </option>
          </select>
          <p class="text-xs text-muted-foreground" data-slot="matrix-hint">
            {{ t('scoreboard.matrixHint') }}
          </p>
          <div
            class="flex items-center gap-1"
            role="group"
            :aria-label="t('scoreboard.matrixDensity')"
            data-slot="matrix-density-toggle"
          >
            <Button
              variant="ghost"
              size="sm"
              data-slot="matrix-density"
              data-density="compact"
              :aria-pressed="density === 'compact'"
              :class="density === 'compact' ? 'bg-muted text-foreground' : ''"
              @click="density = 'compact'"
            >
              {{ t('scoreboard.densityCompact') }}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-slot="matrix-density"
              data-density="detailed"
              :aria-pressed="density === 'detailed'"
              :class="density === 'detailed' ? 'bg-muted text-foreground' : ''"
              @click="density = 'detailed'"
            >
              {{ t('scoreboard.densityDetailed') }}
            </Button>
          </div>
        </div>
        <div
          data-slot="matrix-scroll"
          class="max-h-[70vh] overflow-auto border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          role="region"
          :aria-label="t('scoreboard.matrixRegion')"
          tabindex="0"
          :aria-busy="busy ? 'true' : undefined"
        >
          <Table class="w-auto" :class="density === 'compact' ? '!table-fixed !w-max' : ''">
            <caption class="sr-only">
              {{ t('scoreboard.matrixCaption') }}
            </caption>
            <TableHeader>
              <TableRow class="border-border hover:bg-transparent">
                <TableHead
                  rowspan="3"
                  scope="col"
                  data-frozen="true"
                  class="sticky top-0 left-0 z-40 h-8 w-10 bg-card px-1 text-right align-bottom text-xs"
                >
                  {{ t('scoreboard.rank') }}
                </TableHead>
                <TableHead
                  rowspan="3"
                  scope="col"
                  data-frozen="true"
                  class="sticky top-0 left-10 z-40 h-8 w-32 bg-card px-2 align-bottom text-xs"
                  :aria-sort="ariaSortFor(sort, { kind: 'participant' })"
                >
                  <button
                    type="button"
                    data-slot="matrix-sort"
                    data-sort-key="participant"
                    class="inline-flex items-center gap-1 rounded-sm text-left font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    :title="sortTitle({ kind: 'participant' }, t('scoreboard.targetParticipant'))"
                    @click="toggleSort({ kind: 'participant' })"
                  >
                    {{ t('scoreboard.participant') }}
                    <span aria-hidden="true" class="text-[10px]">
                      {{ sortIndicator({ kind: 'participant' }) }}
                    </span>
                  </button>
                </TableHead>
                <TableHead
                  rowspan="3"
                  scope="col"
                  data-frozen="true"
                  class="sticky top-0 left-[10.5rem] z-40 h-8 w-16 bg-card px-1 text-right align-bottom text-xs max-md:hidden"
                  :aria-sort="ariaSortFor(sort, { kind: 'score' })"
                >
                  <button
                    type="button"
                    data-slot="matrix-sort"
                    data-sort-key="score"
                    class="inline-flex items-center gap-1 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    :title="sortTitle({ kind: 'score' }, t('scoreboard.targetScore'))"
                    @click="toggleSort({ kind: 'score' })"
                  >
                    {{ t('scoreboard.score') }}
                    <span aria-hidden="true" class="text-[10px]">
                      {{ sortIndicator({ kind: 'score' }) }}
                    </span>
                  </button>
                </TableHead>
                <TableHead
                  v-for="group in moduleGroups"
                  :key="group.key"
                  :colspan="group.columns.length"
                  scope="colgroup"
                  data-slot="matrix-module-group"
                  class="sticky top-0 z-30 h-8 border-l border-border bg-card px-1 text-left text-xs font-semibold whitespace-nowrap"
                >
                  {{ group.moduleName }}
                </TableHead>
              </TableRow>
              <TableRow class="border-border hover:bg-transparent">
                <TableHead
                  v-for="group in categoryGroups"
                  :key="group.key"
                  :colspan="group.columns.length"
                  scope="colgroup"
                  data-slot="matrix-category-group"
                  class="sticky top-8 z-30 h-8 border-l border-border bg-card px-1 text-left text-xs font-normal text-muted-foreground"
                  :title="t('scoreboard.categoryTitle', { category: group.category || t('boards.uncategorized'), count: group.columns.length }, group.columns.length)"
                >
                  <span class="block max-w-full truncate" tabindex="0">{{ group.category || t('boards.uncategorized') }}</span>
                </TableHead>
              </TableRow>
              <TableRow class="border-border hover:bg-transparent">
                <TableHead
                  v-for="(column, columnIndex) in columns"
                  :id="`matrix-col-${column.taskUuid}`"
                  :key="column.taskUuid"
                  scope="col"
                  data-slot="matrix-column"
                  class="sticky top-16 z-30 h-12 border-l border-border bg-card px-1 align-bottom"
                  :class="density === 'compact' ? 'w-12' : 'w-[150px] min-w-[150px]'"
                  :aria-sort="ariaSortFor(sort, { kind: 'task', taskUuid: column.taskUuid })"
                  :title="t('scoreboard.columnTitle', { title: column.title, count: column.points }, column.points)"
                >
                  <button
                    type="button"
                    data-slot="matrix-sort"
                    :data-sort-key="`task:${column.taskUuid}`"
                    class="block w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    :title="sortTitle({ kind: 'task', taskUuid: column.taskUuid }, t('scoreboard.targetTask', { title: column.title }))"
                    @click="toggleSort({ kind: 'task', taskUuid: column.taskUuid })"
                  >
                    <template v-if="density === 'compact'">
                      <span class="block text-center text-xs font-medium tabular-nums">
                        {{ ordinalFor(columnIndex) }}
                      </span>
                      <span aria-hidden="true" class="block text-center text-[10px] text-muted-foreground">
                        {{ sortIndicator({ kind: 'task', taskUuid: column.taskUuid }) }}
                      </span>
                    </template>
                    <template v-else>
                      <span class="block max-w-[9rem] truncate text-xs font-medium">
                        {{ column.title }}
                      </span>
                      <span class="block text-[10px] font-normal text-muted-foreground">
                        {{ column.points }} {{ t('common.pointsShort') }}
                        <span aria-hidden="true">
                          {{ sortIndicator({ kind: 'task', taskUuid: column.taskUuid }) }}
                        </span>
                      </span>
                    </template>
                  </button>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow
                v-for="row in sortedRows"
                :key="`${row.subject.type}:${row.subject.uuid}`"
                :data-own="isOwn(row) ? 'true' : undefined"
                :aria-current="isOwn(row) ? 'true' : undefined"
                class="h-9 border-border"
                :class="isOwn(row) ? 'bg-scoreboard-self text-scoreboard-self-text hover:bg-scoreboard-self' : ''"
              >
                <TableCell
                  data-frozen="true"
                  class="sticky left-0 z-20 h-9 w-10 bg-card px-1 text-right font-medium tabular-nums"
                >
                  {{ row.place }}
                </TableCell>
                <TableCell data-frozen="true" class="sticky left-10 z-20 h-9 w-32 bg-card px-2">
                  <span class="block max-w-[7rem] truncate" :title="row.subject.name">
                    {{ row.subject.name }}
                  </span>
                  <span v-if="isOwn(row)" class="text-[10px] font-semibold">{{ t('scoreboard.you') }}</span>
                </TableCell>
                <TableCell
                  data-frozen="true"
                  class="sticky left-[10.5rem] z-20 h-9 w-16 bg-card px-1 text-right max-md:hidden"
                >
                  <span aria-hidden="true" class="block font-semibold tabular-nums">
                    {{ row.score }}
                  </span>
                  <span aria-hidden="true" class="block text-[10px] font-normal text-muted-foreground">
                    {{ row.solvedCount }}/{{ columns.length }}
                  </span>
                  <span class="sr-only" data-slot="matrix-solved-count">
                    {{ t('scoreboard.ownRowSummary', { score: row.score, solved: row.solvedCount, total: columns.length }) }}
                  </span>
                </TableCell>
                <TableCell
                  v-for="column in columns"
                  :key="column.taskUuid"
                  :data-task-uuid="column.taskUuid"
                  data-slot="matrix-cell"
                  class="h-9 border-l border-border px-1 text-center"
                  :data-solved="awarded(row, column) === null ? undefined : 'true'"
                  :data-first-blood="ownsFirstBlood(row, column) ? 'true' : undefined"
                >
                  <span
                    v-if="awarded(row, column) !== null"
                    class="inline-flex items-center justify-center gap-0.5"
                    :class="ownsFirstBlood(row, column) ? 'text-first-blood' : 'text-challenge-solved-text'"
                    :title="cellLabel(row, column)"
                  >
                    <DropletIcon
                      v-if="ownsFirstBlood(row, column)"
                      data-icon="droplet"
                      aria-hidden="true"
                      class="size-3.5 shrink-0"
                    />
                    <CheckIcon v-else aria-hidden="true" class="size-3.5 shrink-0" />
                    <span
                      aria-hidden="true"
                      class="text-[10px] font-medium tabular-nums"
                      :class="density === 'compact' ? 'sr-only' : ''"
                    >
                      {{ awarded(row, column) }}
                    </span>
                    <span class="sr-only" data-slot="cell-label">{{ cellLabel(row, column) }}</span>
                  </span>
                  <span v-else class="text-muted-foreground" :title="cellLabel(row, column)">
                    <span aria-hidden="true">–</span>
                    <span class="sr-only" data-slot="cell-label">{{ cellLabel(row, column) }}</span>
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </template>

      <div class="mt-3 flex flex-col gap-2 text-xs text-muted-foreground">
        <div data-slot="matrix-legend" class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="inline-flex items-center gap-1">
            <CheckIcon aria-hidden="true" class="size-3.5 text-challenge-solved-text" />
            {{ t('scoreboard.legendSolved') }}
          </span>
          <span class="inline-flex items-center gap-1">
            <DropletIcon aria-hidden="true" data-icon="droplet" class="size-3.5 text-first-blood" />
            {{ t('scoreboard.legendFirstBlood') }}
          </span>
          <span class="inline-flex items-center gap-1">
            <span aria-hidden="true">–</span>
            {{ t('scoreboard.legendUnsolved') }}
          </span>
          <span class="inline-flex items-center gap-1">
            <span aria-hidden="true" class="inline-block size-3 border border-scoreboard-self-border bg-scoreboard-self" />
            {{ t('scoreboard.legendYourRow') }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div class="flex flex-wrap items-center gap-2" data-slot="matrix-rows-pagination">
            <span data-slot="matrix-rows-status" aria-live="polite">{{ rowsStatus }}</span>
            <span v-if="searchStatus" data-slot="matrix-search-status">{{ searchStatus }}</span>
            <Button
              v-if="rowBounds?.hasPrevious"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="previousRows"
            >
              {{ t('scoreboard.previousParticipants') }}
            </Button>
            <Button
              v-if="rowBounds?.hasNext"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="nextRows"
            >
              {{ t('scoreboard.nextParticipants') }}
            </Button>
          </div>
          <div class="flex flex-wrap items-center gap-2" data-slot="matrix-columns-pagination">
            <span data-slot="matrix-columns-status">{{ columnsStatus }}</span>
            <Button
              v-if="columnBounds?.hasPrevious"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="previousColumns"
            >
              {{ t('scoreboard.previousTasks') }}
            </Button>
            <Button
              v-if="columnBounds?.hasNext"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="nextColumns"
            >
              {{ t('scoreboard.nextTasks') }}
            </Button>
          </div>
        </div>
        <p v-if="matrix.scoreSemantics === 'BOARD_TOTAL'" data-slot="matrix-score-semantics">
          {{ t('scoreboard.scoreSemantics') }}
        </p>
        <p v-if="!matrix.historyAvailable" data-slot="matrix-history-note">
          {{ t('scoreboard.historyUnavailable') }}
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped>
/*
 * The shadcn table ships its own scroll wrapper. The matrix owns one labelled,
 * two-axis scroll region, so the inner wrapper must not become a second one.
 */
:deep([data-slot='table-container']) {
  overflow: visible;
}

/*
 * Frozen identity cells must stay opaque while the task columns scroll
 * underneath them. These are the existing theme tokens, not new colours.
 */
:deep(th[data-frozen='true']),
:deep(td[data-frozen='true']) {
  background-color: var(--card);
}

:deep(tr[data-own='true'] td[data-frozen='true']) {
  background-color: var(--scoreboard-self-bg);
}
</style>
