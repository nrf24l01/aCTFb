<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CircleCheckIcon, DropletIcon, LockIcon, RotateCcwIcon, ClockIcon } from '@lucide/vue'
import type { TaskListItem } from '@/shared/types/api'

const props = defineProps<{
  task: TaskListItem
  boardUuid: string
  moduleUuid: string
  /** True when this task is the one open in the overlay. */
  selected?: boolean
}>()

const { t } = useI18n()

/**
 * A tile is a real link to the module route plus `?task=<uuid>`. Navigating to
 * it opens the overlay without remounting the grid, so the grid DOM, column
 * count, filter, search and scroll position all survive open/close, Back and
 * Forward. The canonical standalone URL stays available from the overlay.
 */
const target = computed(() => ({
  name: 'module',
  params: { boardUuid: props.boardUuid, moduleUuid: props.moduleUuid },
  query: { task: props.task.uuid },
}))

/*
 * The V4 state machine. Solving must not change geometry, so every state
 * keeps the same box: only surface, border, text weight and size change.
 * The icon plus label stays the non-colour cue for every state.
 */
const state = computed(() => {
  if (props.task.solved) return 'solved'
  if (props.task.mySubmissionStatus === 'PENDING_REVIEW') return 'pending'
  if (props.task.mySubmissionStatus === 'REJECTED') return 'rejected'
  if (props.task.status === 'LOCKED') return 'locked'
  return 'available'
})
const stateLabel = computed(() => {
  switch (state.value) {
    case 'solved': return t('challenges.solved')
    case 'pending': return t('boards.taskState.inReview')
    case 'rejected': return t('boards.taskState.changesRequested')
    case 'locked': return t('boards.taskState.locked')
    default: return ''
  }
})
</script>

<template>
  <RouterLink
    :to="target"
    :data-task-uuid="task.uuid"
    :aria-current="selected ? 'page' : undefined"
    class="task-tile"
    :class="[`task-tile--${state}`, {
      'task-tile--selected': selected,
      'task-tile--first-blood': task.firstBloodOwn === true,
    }]"
  >
    <span class="task-tile__title">{{ task.title }}</span>
    <span class="task-tile__line">
      <span class="task-tile__points">{{ task.points }}<span class="task-tile__unit">{{ ' ' + t('common.pointsShort') }}</span></span>
      <!-- Fix E: an own-FB tile is BOTH solved and an achievement — show the
           success check + Solved (the non-colour solved cue) and the gold
           droplet + First blood together. -->
      <span v-if="task.firstBloodOwn" class="task-tile__state task-tile__state--solved">
        <CircleCheckIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ t('challenges.solved') }}
      </span>
      <span v-if="task.firstBloodOwn" class="task-tile__state task-tile__state--first-blood">
        <DropletIcon aria-hidden="true" data-icon="droplet" class="size-3.5 shrink-0" />
        {{ t('scoreboard.firstBlood') }}
      </span>
      <span v-else-if="state === 'solved'" class="task-tile__state task-tile__state--solved">
        <CircleCheckIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ t('challenges.solved') }}
      </span>
      <span v-else-if="state === 'pending'" class="task-tile__state">
        <ClockIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ stateLabel }}
      </span>
      <span v-else-if="state === 'rejected'" class="task-tile__state">
        <RotateCcwIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ stateLabel }}
      </span>
      <span v-else-if="state === 'locked'" class="task-tile__state">
        <LockIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ stateLabel }}
      </span>
    </span>
  </RouterLink>
</template>

<style scoped>
/*
 * V4 challenge tile hierarchy. Available tiles are the elevated surface with a
 * strong neutral border and primary foreground; solved tiles drop to the page
 * surface with a quiet neutral border and secondary text — never the success
 * colour on the box, the success check icon alone is the colour cue. States
 * never change the tile's box, so solving causes no grid reflow. The first
 * blood achievement overrides the border with its gold token and adds the
 * droplet label as the non-colour cue.
 */
.task-tile {
  display: flex;
  min-height: 5.25rem;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.375rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--challenge-available-border);
  border-radius: var(--radius);
  background-color: var(--challenge-available-bg);
  color: var(--challenge-available-fg);
}

.task-tile:hover {
  background-color: var(--accent);
}

.task-tile:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.task-tile--solved {
  background-color: var(--challenge-solved-bg);
  border-color: var(--challenge-solved-border);
}

.task-tile--solved:hover {
  background-color: var(--challenge-solved-bg);
  border-color: var(--challenge-solved-border);
}

.task-tile--solved .task-tile__title {
  font-weight: 400;
}

.task-tile--solved .task-tile__line,
.task-tile--solved .task-tile__unit {
  color: var(--challenge-solved-text);
}

.task-tile--solved .task-tile__points {
  font-size: 0.9375rem;
  font-weight: 500;
}

.task-tile--pending {
  border-color: var(--status-attention-border);
}

.task-tile--rejected {
  border-color: var(--status-error-border);
}

.task-tile--locked {
  background-color: var(--challenge-solved-bg);
  border-color: var(--status-restricted-border);
}

.task-tile--first-blood {
  border-color: var(--first-blood-border);
}

.task-tile--selected {
  box-shadow: inset 0 0 0 1px var(--ring);
}

.task-tile__title {
  font-size: 0.9375rem;
  font-weight: 500;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.task-tile__line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.375rem;
  font-size: 0.75rem;
  color: var(--challenge-available-fg);
}

.task-tile__points {
  font-size: 1.1875rem;
  font-weight: 600;
  line-height: 1.4rem;
  color: inherit;
  font-variant-numeric: tabular-nums;
}

.task-tile__unit {
  font-size: 0.75rem;
  font-weight: 400;
  color: var(--muted-foreground);
}

.task-tile__state {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  white-space: nowrap;
  color: var(--muted-foreground);
}

.task-tile__state--solved {
  color: var(--status-success-ink);
}

.task-tile__state--first-blood {
  color: var(--first-blood);
}
</style>
