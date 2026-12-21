<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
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

const { t } = useI18n()
const ownSubject = computed(() => props.own?.subject ?? null)

/**
 * Sorting is a local view of the rows already loaded. It never recomputes
 * `place`/`score`, never re-ties ranks and never changes the own entry; the
 * server's board places stay visible exactly as returned.
 */
const sort = ref<RankingSort | null>(null)

const rows = computed(() => sortScoreboardItems(props.items, sort.value))
const activeLabel = computed(() => sortLabel(sort.value, undefined, t))

function toggle(target: SortTarget) {
  sort.value = cycleSort(sort.value, target) as RankingSort | null
}

function headerTitle(target: SortTarget, label: string): string {
  const next = cycleSort(sort.value, target)
  if (!next) return t('scoreboard.sortTitleServer', { label })
  return t(
    next.direction === 'asc' ? 'scoreboard.sortTitleAsc' : 'scoreboard.sortTitleDesc',
    { label },
  )
}

function indicator(target: SortTarget): string {
  const state = ariaSortFor(sort.value, target)
  if (state === 'ascending') return '▲'
  if (state === 'descending') return '▼'
  return '↕'
}
</script>

<template>
  <!-- Fix A phone layout: rank | identity | score on one line, solved and
       first blood on a second line under the name — no clipped columns. -->
  <div class="md:hidden" data-slot="ranking-compact">
    <div class="mb-2 flex items-center gap-2" role="group" :aria-label="t('scoreboard.sortGroup')">
      <button
        type="button"
        data-slot="ranking-sort"
        data-sort-key="participant"
        class="inline-flex min-h-11 items-center gap-1 rounded-sm border border-border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        :aria-pressed="sort?.kind === 'participant' ? 'true' : 'false'"
        @click="toggle({ kind: 'participant' })"
      >
        {{ t('scoreboard.sortByName') }}
        <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'participant' }) }}</span>
      </button>
      <button
        type="button"
        data-slot="ranking-sort"
        data-sort-key="score"
        class="inline-flex min-h-11 items-center gap-1 rounded-sm border border-border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        :aria-pressed="sort?.kind === 'score' ? 'true' : 'false'"
        @click="toggle({ kind: 'score' })"
      >
        {{ t('scoreboard.sortByScore') }}
        <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'score' }) }}</span>
      </button>
    </div>
    <ul class="divide-y divide-border border border-border" data-slot="ranking-compact-list">
      <li
        v-for="entry in rows"
        :key="`c-${entry.subject.type}:${entry.subject.uuid}`"
        class="p-3"
        :class="isSameSubject(entry.subject, ownSubject) ? 'bg-scoreboard-self text-scoreboard-self-text' : ''"
        :data-own="isSameSubject(entry.subject, ownSubject) ? 'true' : undefined"
      >
        <div class="flex items-baseline justify-between gap-3">
          <span class="flex min-w-0 items-baseline gap-2">
            <span class="font-semibold tabular-nums">{{ entry.place }}</span>
            <span class="min-w-0 break-words font-medium">{{ entry.subject.name }}</span>
            <span
              v-if="isSameSubject(entry.subject, ownSubject)"
              class="shrink-0 text-xs font-semibold text-scoreboard-self-text"
            >
              {{ t('scoreboard.you') }}
            </span>
          </span>
          <span class="shrink-0 text-right">
            <span class="block font-semibold tabular-nums">{{ entry.score }}</span>
            <span class="sr-only">{{ t('scoreboard.pointsUnit') }}</span>
          </span>
        </div>
        <p class="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
          <span>
            {{ entry.solvedCount === null || entry.solvedCount === undefined ? '—' : t('scoreboard.solvedCount', { count: entry.solvedCount }) }}
            <span class="sr-only">{{ t('scoreboard.solvedHint') }}</span>
          </span>
          <span class="inline-flex items-center gap-1" :class="entry.firstBloodCount ? 'text-first-blood' : ''">
            <DropletIcon v-if="entry.firstBloodCount" aria-hidden="true" class="size-3" />
            {{ t('scoreboard.firstBloodCount', { count: entry.firstBloodCount ?? 0 }) }}
          </span>
        </p>
      </li>
    </ul>
  </div>

  <div
    class="hidden w-full max-w-full overflow-x-auto border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:block"
    data-slot="scoreboard-scroll"
    role="region"
    :aria-label="t('scoreboard.scrollRegion')"
    tabindex="0"
  >
    <Table class="w-full min-w-[28rem]">
      <TableHeader>
        <TableRow class="border-border hover:bg-transparent">
          <TableHead scope="col" class="w-12 text-right">{{ t('scoreboard.rank') }}</TableHead>
          <TableHead scope="col" class="w-64" :aria-sort="ariaSortFor(sort, { kind: 'participant' })">
            <button
              type="button"
              data-slot="ranking-sort"
              data-sort-key="participant"
              class="inline-flex items-center gap-1 rounded-sm text-left font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              :title="headerTitle({ kind: 'participant' }, t('scoreboard.targetParticipant'))"
              @click="toggle({ kind: 'participant' })"
            >
              {{ t('scoreboard.participant') }}
              <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'participant' }) }}</span>
            </button>
          </TableHead>
          <TableHead scope="col" class="w-20 text-right" :aria-sort="ariaSortFor(sort, { kind: 'score' })">
            <button
              type="button"
              data-slot="ranking-sort"
              data-sort-key="score"
              class="inline-flex items-center gap-1 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              :title="headerTitle({ kind: 'score' }, t('scoreboard.targetScore'))"
              @click="toggle({ kind: 'score' })"
            >
              {{ t('scoreboard.score') }}
              <span aria-hidden="true" class="text-xs">{{ indicator({ kind: 'score' }) }}</span>
            </button>
          </TableHead>
          <TableHead scope="col" class="w-20 text-right font-medium">{{ t('challenges.solved') }}</TableHead>
          <TableHead scope="col" class="w-24 text-right">
            <span class="inline-flex items-center gap-1 font-medium">
              {{ t('scoreboard.firstBlood') }}
              <span aria-hidden="true" class="text-first-blood">
                <DropletIcon aria-hidden="true" class="size-3.5" />
              </span>
              <span class="sr-only">{{ t('scoreboard.firstBloodCountLabel') }}</span>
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
            <span class="block max-w-[16rem] truncate" :title="entry.subject.name">
              {{ entry.subject.name }}
            </span>
            <span
              v-if="isSameSubject(entry.subject, ownSubject)"
              class="text-xs font-semibold text-scoreboard-self-text"
            >{{ ' ' + t('scoreboard.you') }}</span>
          </TableCell>
          <TableCell class="text-right font-semibold tabular-nums">{{ entry.score }}</TableCell>
          <TableCell class="text-right tabular-nums text-muted-foreground">{{ entry.solvedCount ?? '—' }}</TableCell>
          <TableCell class="text-right tabular-nums" :class="entry.firstBloodCount ? 'text-first-blood' : 'text-muted-foreground'">
            <span class="inline-flex items-center justify-end gap-1">
              <DropletIcon v-if="entry.firstBloodCount" aria-hidden="true" class="size-3" />
              <span class="sr-only">{{ t('scoreboard.firstBloodAchievements', { count: entry.firstBloodCount ?? 0 }) }}</span>
              <span aria-hidden="true">{{ entry.firstBloodCount ?? 0 }}</span>
            </span>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>

  <p v-if="activeLabel" class="mt-2 text-xs text-muted-foreground" data-slot="ranking-sort-note">
    {{ t('scoreboard.sortNote', { label: activeLabel }) }}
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
