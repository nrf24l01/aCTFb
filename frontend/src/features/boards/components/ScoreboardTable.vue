<script setup lang="ts">
import { computed, ref } from 'vue'
import { DropletIcon } from '@lucide/vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { isSameSubject } from '@/features/boards/scoreboard/ranking'
import {
  ariaSortFor,
  cycleSort,
  sortLabel,
  sortScoreboardItems,
} from '@/features/boards/scoreboard/sorting'
import type { RankingSort, SortTarget } from '@/features/boards/scoreboard/sorting'
import type { ScoreboardItem } from '@/shared/types/api'

const props = defineProps<{
  /** Canonical server rows in server order; already filtered by search. */
  items: ScoreboardItem[]
  /** The caller's authoritative own entry, matched by subject type + uuid. */
  own?: ScoreboardItem | null
}>()

const ownSubject = computed(() => props.own?.subject ?? null)

/**
 * Sorting is a local view of the rows already loaded. It never recomputes
 * `place`/`score`, never re-ties ranks and never changes the own entry; the
 * server's board places stay visible exactly as returned.
 */
const sort = ref<RankingSort | null>(null)

const rows = computed(() => sortScoreboardItems(props.items, sort.value))
const activeLabel = computed(() => sortLabel(sort.value))

function toggle(target: SortTarget) {
  sort.value = cycleSort(sort.value, target) as RankingSort | null
}

function headerTitle(target: SortTarget, label: string): string {
  const next = cycleSort(sort.value, target)
  if (!next) return `Sort by ${label}; activates the server order`
  return next.direction === 'asc'
    ? `Sort by ${label}, ascending`
    : `Sort by ${label}, descending`
}

function indicator(target: SortTarget): string {
  const state = ariaSortFor(sort.value, target)
  if (state === 'ascending') return '▲'
  if (state === 'descending') return '▼'
  return '↕'
}
</script>

<template>
  <div
    class="w-full max-w-full overflow-x-auto border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    data-slot="scoreboard-scroll"
    role="region"
    aria-label="Board ranking, horizontally scrollable"
    tabindex="0"
  >
    <Table class="w-full min-w-[28rem]">
      <TableHeader>
        <TableRow class="border-border hover:bg-transparent">
          <TableHead scope="col" class="w-12 text-right">Rank</TableHead>
          <TableHead scope="col" class="w-64" :aria-sort="ariaSortFor(sort, { kind: 'participant' })">
            <button
              type="button"
              data-slot="ranking-sort"
              data-sort-key="participant"
              class="inline-flex items-center gap-1 rounded-sm text-left font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              :title="headerTitle({ kind: 'participant' }, 'participant name')"
              @click="toggle({ kind: 'participant' })"
            >
              Participant
              <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'participant' }) }}</span>
            </button>
          </TableHead>
          <TableHead scope="col" class="w-20 text-right" :aria-sort="ariaSortFor(sort, { kind: 'score' })">
            <button
              type="button"
              data-slot="ranking-sort"
              data-sort-key="score"
              class="inline-flex items-center gap-1 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              :title="headerTitle({ kind: 'score' }, 'board score')"
              @click="toggle({ kind: 'score' })"
            >
              Score
              <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'score' }) }}</span>
            </button>
          </TableHead>
          <TableHead scope="col" class="w-20 text-right font-medium">Solved</TableHead>
          <TableHead scope="col" class="w-24 text-right">
            <span class="inline-flex items-center gap-1 font-medium">
              First blood
              <span aria-hidden="true" class="text-first-blood">
                <DropletIcon aria-hidden="true" class="size-3.5" />
              </span>
              <span class="sr-only">count of tasks solved first by this participant</span>
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="entry in rows"
          :key="`${entry.subject.type}:${entry.subject.uuid}`"
          :data-own="isSameSubject(entry.subject, ownSubject) ? 'true' : undefined"
          :aria-current="isSameSubject(entry.subject, ownSubject) ? 'true' : undefined"
          class="border-border"
          :class="
            isSameSubject(entry.subject, ownSubject)
              ? 'bg-scoreboard-self text-scoreboard-self-text hover:bg-scoreboard-self'
              : ''
          "
        >
          <TableCell class="text-right font-medium tabular-nums">{{ entry.place }}</TableCell>
          <TableCell>
            <span class="block max-w-[14rem] truncate" :title="entry.subject.name">
              {{ entry.subject.name }}
            </span>
            <span
              v-if="isSameSubject(entry.subject, ownSubject)"
              class="text-xs font-semibold text-scoreboard-self-text"
            >
              You
            </span>
          </TableCell>
          <TableCell class="text-right font-semibold tabular-nums">{{ entry.score }}</TableCell>
          <TableCell class="text-right tabular-nums text-muted-foreground">{{ entry.solvedCount ?? '—' }}</TableCell>
          <TableCell class="text-right tabular-nums" :class="entry.firstBloodCount ? 'text-first-blood' : 'text-muted-foreground'">
            <span class="inline-flex items-center justify-end gap-1">
              <DropletIcon v-if="entry.firstBloodCount" aria-hidden="true" class="size-3" />
              <span class="sr-only">{{ entry.firstBloodCount ?? 0 }} first blood achievements</span>
              <span aria-hidden="true">{{ entry.firstBloodCount ?? 0 }}</span>
            </span>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>

  <p v-if="activeLabel" class="mt-2 text-xs text-muted-foreground" data-slot="ranking-sort-note">
    Sorted by {{ activeLabel }} within this loaded ranking. Places stay as assigned by the server.
  </p>
</template>

<style scoped>
/*
 * The shadcn table ships its own scroll wrapper. This component owns one
 * labelled, keyboard-reachable scroll region instead, so the inner wrapper must
 * not become a second nested horizontal scroller.
 */
:deep([data-slot='table-container']) {
  overflow: visible;
  width: auto;
}
</style>
