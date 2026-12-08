<script setup lang="ts">
import { computed } from 'vue'
import { Badge } from '@/components/ui/badge'
import StatusPill from '@/components/layout/StatusPill.vue'
import {
  boardActionLabel,
  boardModuleSummary,
  scheduleSummary,
} from '@/features/boards/boardPresentation'
import type { BoardListItem } from '@/shared/types/api'

const props = defineProps<{ board: BoardListItem }>()

const schedule = computed(() => scheduleSummary(props.board))
const summary = computed(() => boardModuleSummary(props.board))
const action = computed(() => boardActionLabel(props.board))
</script>

<template>
  <RouterLink
    :to="`/boards/${board.uuid}`"
    class="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
  >
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="min-w-0 break-words text-sm font-semibold">{{ board.name }}</span>
        <StatusPill v-if="board.status !== 'ACTIVE'" :status="board.status" />
        <Badge v-if="board.joined" variant="secondary" class="rounded-none">Joined</Badge>
      </div>
      <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{{ summary }}</span>
        <span v-if="schedule">{{ schedule }}</span>
        <span v-if="board.participationMode === 'TEAM'">Teams</span>
        <span v-if="board.rating.visibility === 'HIDDEN'">Rating hidden</span>
      </p>
    </div>
    <span class="shrink-0 text-xs font-medium text-primary">{{ action }}</span>
  </RouterLink>
</template>
