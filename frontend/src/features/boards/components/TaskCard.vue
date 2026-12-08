<script setup lang="ts">
import { CircleCheckIcon, LockIcon } from '@lucide/vue'
import type { TaskListItem } from '@/shared/types/api'

defineProps<{
  task: TaskListItem
  boardUuid: string
  moduleUuid: string
  /** `taskUuid` from the current module route, when one is selected. */
  selected?: boolean
}>()
</script>

<template>
  <RouterLink
    :to="`/boards/${boardUuid}/modules/${moduleUuid}/tasks/${task.uuid}`"
    :data-task-uuid="task.uuid"
    :aria-current="selected ? 'page' : undefined"
    class="task-tile"
    :class="{ 'task-tile--solved': task.solved, 'task-tile--selected': selected }"
  >
    <span class="task-tile__title">{{ task.title }}</span>
    <span class="task-tile__line">
      <span class="task-tile__points">{{ task.points }} pts</span>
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
 * Tiles are square, quiet surfaces. Solved cards get the semantic success mix,
 * selected cards get only the neutral selected surface plus an inset ring, and
 * the label/icon remains the non-colour status cue.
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
  background-color: color-mix(in srgb, var(--status-success-ink) 8%, var(--card));
}

.task-tile--solved:hover {
  background-color: color-mix(in srgb, var(--status-success-ink) 12%, var(--card));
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
  align-items: center;
  justify-content: space-between;
  gap: 0.375rem;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

.task-tile__points {
  font-variant-numeric: tabular-nums;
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
