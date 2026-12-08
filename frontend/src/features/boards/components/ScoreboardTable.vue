<script setup lang="ts">
import { computed } from 'vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { isSameSubject } from '@/features/boards/scoreboard/ranking'
import type { ScoreboardItem } from '@/shared/types/api'

const props = defineProps<{
  /** Canonical server rows in server order; already filtered by search. */
  items: ScoreboardItem[]
  /** The caller's authoritative own entry, matched by subject type + uuid. */
  own?: ScoreboardItem | null
}>()

const ownSubject = computed(() => props.own?.subject ?? null)
</script>

<template>
  <div
    class="overflow-x-auto border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    data-slot="scoreboard-scroll"
    role="region"
    aria-label="Board ranking, horizontally scrollable"
    tabindex="0"
  >
    <Table>
      <TableHeader>
        <TableRow class="border-border hover:bg-transparent">
          <TableHead class="w-16 text-right">Rank</TableHead>
          <TableHead class="w-full">Participant</TableHead>
          <TableHead class="w-24 text-right">Score</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="entry in items"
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
          <TableCell class="w-full max-w-0">
            <span class="block truncate" :title="entry.subject.name">{{ entry.subject.name }}</span>
            <span
              v-if="isSameSubject(entry.subject, ownSubject)"
              class="text-xs font-semibold text-scoreboard-self-text"
            >
              You
            </span>
          </TableCell>
          <TableCell class="text-right font-semibold tabular-nums">{{ entry.score }}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</template>

<style scoped>
/*
 * The shadcn table ships its own scroll wrapper. This component owns one
 * labelled, keyboard-reachable scroll region instead, so the inner wrapper must
 * not become a second nested horizontal scroller.
 */
:deep([data-slot='table-container']) {
  overflow: visible;
}
</style>
