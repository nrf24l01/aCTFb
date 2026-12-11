<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheckIcon, LockIcon } from '@lucide/vue'
import type { TaskListItem } from '@/shared/types/api'

const props = defineProps<{
  task: TaskListItem
  boardUuid: string
  moduleUuid: string
  /** True when this task is the one open in the overlay. */
  selected?: boolean
}>()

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
</script>

<template>
  <RouterLink
    :to="target"
    :data-task-uuid="task.uuid"
    :aria-current="selected ? 'page' : undefined"
    class="task-tile"
    :class="{ 'task-tile--solved': task.solved, 'task-tile--selected': selected }"
  >
    <span class="task-tile__title">{{ task.title }}</span>
    <span class="task-tile__line">
      <span class="task-tile__points">{{ task.points }}<span class="task-tile__unit"> pts</span></span>
      <span v-if="task.solved" class="task-tile__state task-tile__state--solved">
        <CircleCheckIcon aria-hidden="true" class="size-3.5 shrink-0" />
        Solved
      </span>
      <span v-else-if="task.status === 'LOCKED'" class="task-tile__state">
        <LockIcon aria-hidden="true" class="size-3.5 shrink-0" />
        Locked
      </span>
    </span>
  </RouterLink>
</template>

<style scoped>
/*
 * Tiles are quiet surfaces: 76–92px tall, 12–14px padding, a wrapping title and
 * one 16px semibold points value with a secondary unit. Unsolved tiles keep the
 * normal card surface; solved tiles drop the fill entirely so the page
 * background shows through and the success border alone marks the state.
 * Selected cards get the neutral selected surface plus an inset ring, hover
 * stays the transient muted feedback, and the label/icon remains the
 * non-colour status cue.
 */
.task-tile {
  display: flex;
  min-height: 5.25rem;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.375rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background-color: var(--card);
  color: var(--card-foreground);
}

.task-tile:hover {
  background-color: var(--muted);
}

.task-tile:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.task-tile--solved {
  border-color: var(--status-success-border);
  background-color: transparent;
}

.task-tile--selected {
  background-color: var(--secondary);
  box-shadow: inset 0 0 0 1px var(--ring);
}

.task-tile--selected:hover {
  background-color: var(--secondary);
}

.task-tile__title {
  font-size: 0.9375rem;
  font-weight: 600;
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
  color: var(--muted-foreground);
}

.task-tile__points {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.25rem;
  color: var(--foreground);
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
}

.task-tile__state--solved {
  color: var(--status-success-ink);
}
</style>
