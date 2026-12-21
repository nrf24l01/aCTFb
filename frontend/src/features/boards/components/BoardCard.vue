<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Badge } from '@/components/ui/badge'
import StatusPill from '@/components/layout/StatusPill.vue'
import {
  boardActionLabel,
  boardModuleSummary,
  scheduleSummary,
} from '@/features/boards/boardPresentation'
import type { BoardListItem } from '@/shared/types/api'

const props = defineProps<{ board: BoardListItem }>()

const { t } = useI18n()
const schedule = computed(() => scheduleSummary(props.board, t))
const summary = computed(() => boardModuleSummary(props.board, t))
const action = computed(() => boardActionLabel(props.board, t))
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
        <Badge v-if="board.joined" variant="secondary" class="rounded-none">{{ t('boards.joined') }}</Badge>
      </div>
      <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{{ summary }}</span>
        <span v-if="schedule">{{ schedule }}</span>
        <span v-if="board.participationMode === 'TEAM'">{{ t('boards.participation.teams') }}</span>
        <span v-if="board.rating.visibility === 'HIDDEN'">{{ t('boards.ratingHidden') }}</span>
      </p>
    </div>
    <span class="shrink-0 text-xs font-medium text-primary">{{ action }}</span>
  </RouterLink>
</template>
