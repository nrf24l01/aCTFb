<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import { moduleFormatLabel } from '@/features/boards/format'
import TaskCard from '@/features/boards/components/TaskCard.vue'
import TaskProgress from '@/features/boards/components/TaskProgress.vue'
import { useModuleTasks } from '@/features/boards/useModuleTasks'
import { formatDateTime } from '@/shared/lib/format'
import { renderMarkdown } from '@/shared/lib/markdown'

const route = useRoute()
const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
// Optional: the workspace route may carry the selected task. Older callers and
// test route mocks do not, so the grid must work without it.
const selectedTaskUuid = computed(() => {
  const value = route.params.taskUuid
  return value ? String(value) : null
})

const {
  board,
  module,
  tasks,
  tasksTotal,
  tasksLoading,
  tasksError,
  completion,
  searchQuery,
  loading,
  error,
  tasksUnavailable,
  isPreview,
  isTaskModule,
  moduleProgress,
  showTaskControls,
  hasMoreTasks,
  searchActive,
  visibleTasks,
  taskGroups,
  filterOptions,
  load,
  refreshProgress,
  selectCompletion,
  clearFilters,
  retryTasks,
  loadMoreTasks,
} = useModuleTasks({ boardUuid, moduleUuid })

const isPentest = computed(() => module.value?.type === 'PENTEST')
// A normal single-type FLAG module needs no permanent format caption; other
// task adapters keep the label because it predicts the interaction.
const showFormatLabel = computed(() => {
  if (!isTaskModule.value) return false
  const allowed = module.value?.allowedTaskTypes ?? []
  return !(module.value?.type === 'TASKS' && allowed.length === 1 && allowed[0] === 'FLAG')
})
const emptyTitle = computed(() => {
  if (completion.value === 'SOLVED') return 'No solved tasks'
  if (completion.value === 'UNSOLVED') return 'No unsolved tasks'
  return 'No tasks available'
})
const emptyDescription = computed(() =>
  completion.value === 'ALL'
    ? 'Tasks appear when the organizer publishes them and the module is active.'
    : undefined,
)
const searchEmptyDescription = computed(() =>
  hasMoreTasks.value
    ? 'Only loaded task titles and categories are searched. Load more tasks to widen the search.'
    : 'No loaded task title or category matches this search.',
)
const taskCountLabel = computed(() => {
  if (searchActive.value) {
    const loaded = `Showing ${visibleTasks.value.length} of ${tasks.value.length} loaded tasks`
    return hasMoreTasks.value ? `${loaded} · more tasks not loaded` : loaded
  }
  if (hasMoreTasks.value) {
    return `Showing ${tasks.value.length} of ${tasksTotal.value} tasks`
  }
  return ''
})
const scheduleLabel = computed(() => {
  const start = module.value?.startsAt ? formatDateTime(module.value.startsAt) : ''
  const end = module.value?.endsAt ? formatDateTime(module.value.endsAt) : ''
  if (start && end) return `${start} → ${end}`
  if (start) return `Starts ${start}`
  if (end) return `Ends ${end}`
  return ''
})

// Current-scope list metadata can reserve a loading pane, never grant access.
function taskTypeFor(uuid: string) {
  if (module.value?.uuid !== moduleUuid.value) return null
  return tasks.value.find((task) => task.uuid === uuid)?.type ?? null
}
defineExpose({ refreshProgress, taskTypeFor })
</script>

<template>
  <PageContainer fluid>
    <div class="mb-4 text-sm">
      <RouterLink
        :to="`/boards/${boardUuid}`"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ board?.name ?? 'Board' }}
      </RouterLink>
    </div>

    <LoadingState v-if="loading" :rows="5" />

    <ErrorAlert v-else-if="error" :error="error" title="Could not load module">
      <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>

    <template v-else-if="module">
      <PageHeader :title="module.name">
        <template v-if="module.description" #description>
          <!-- Sanitised by renderMarkdown; description-only, same subtitle slot. -->
          <div
            class="markdown-body markdown-body-inline"
            v-html="renderMarkdown(module.description)"
          />
        </template>
      </PageHeader>

      <div
        v-if="module.status !== 'ACTIVE' || showFormatLabel || scheduleLabel"
        class="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground"
      >
        <StatusPill v-if="module.status !== 'ACTIVE'" :status="module.status" />
        <span v-if="showFormatLabel">{{ moduleFormatLabel(module.type, module.allowedTaskTypes) }}</span>
        <span v-if="scheduleLabel">{{ scheduleLabel }}</span>
      </div>

      <Alert v-if="isPreview" class="mb-6 rounded-none border-gold/60 bg-black">
        <AlertTitle>Organizer preview</AlertTitle>
        <AlertDescription>
          You are viewing this module as staff without joining the board. Submissions and instance actions need
          participation.
        </AlertDescription>
      </Alert>

      <section v-if="isPentest" class="mb-6 space-y-3" aria-labelledby="pentest-heading">
        <h2 id="pentest-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Pentest lab
        </h2>
        <p class="text-sm text-muted-foreground">
          Start the approved lab environment and submit your report. The environment expires with the module/board.
        </p>
        <Button as-child>
          <RouterLink :to="`/boards/${boardUuid}/modules/${moduleUuid}/pentest`">Open Pentest lab</RouterLink>
        </Button>
      </section>

      <section v-if="!isPentest" aria-labelledby="tasks-heading">
        <h2 id="tasks-heading" class="sr-only">
          Tasks
        </h2>
        <EmptyState
          v-if="tasksUnavailable"
          :title="isPreview ? 'Preview only' : 'Join the board to view tasks'"
          :description="
            isPreview
              ? 'You are viewing this module as staff. The task list needs live participant access, so it is not shown here.'
              : 'Task lists are available to participants. Open the board and join to take part.'
          "
        />
        <template v-else>
          <div v-if="moduleProgress" class="mb-3 max-w-96">
            <TaskProgress
              :solved-tasks="moduleProgress.solvedTasks"
              :total-tasks="moduleProgress.totalTasks"
              label="Task progress"
              compact
            />
          </div>
          <div class="mb-3 flex flex-wrap items-center gap-2">
            <Input
              v-if="tasks.length > 0"
              v-model="searchQuery"
              type="search"
              class="min-h-11 w-full max-w-xs bg-card"
              aria-label="Search loaded task titles and categories"
              placeholder="Search tasks"
            />
            <div
              v-if="showTaskControls"
              class="flex flex-wrap gap-2"
              role="group"
              aria-label="Task completion filter"
            >
              <button
                v-for="option in filterOptions"
                :key="option.value"
                type="button"
                class="min-h-11 min-w-11 border border-transparent px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                :class="
                  completion === option.value
                    ? 'bg-secondary text-foreground shadow-[inset_0_-2px_0_0_var(--subtle)]'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                "
                :aria-pressed="completion === option.value"
                @click="selectCompletion(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
          <p
            v-if="taskCountLabel"
            class="mb-3 text-xs text-muted-foreground"
            data-slot="task-count"
          >
            {{ taskCountLabel }}
          </p>
          <LoadingState v-if="tasksLoading && tasks.length === 0" :rows="3" />
          <ErrorAlert v-if="tasksError" :error="tasksError" title="Could not load tasks">
            <Button variant="ghost" class="mt-2" @click="retryTasks">Retry</Button>
          </ErrorAlert>
          <EmptyState
            v-if="!tasksLoading && !tasksError && tasks.length === 0 && !searchActive"
            :title="emptyTitle"
            :description="emptyDescription"
          >
            <Button v-if="completion !== 'ALL'" variant="outline" @click="clearFilters">
              Show all tasks
            </Button>
          </EmptyState>
          <EmptyState
            v-else-if="!tasksLoading && !tasksError && visibleTasks.length === 0"
            title="No matching tasks"
            :description="searchEmptyDescription"
          >
            <Button variant="outline" @click="clearFilters">Clear search</Button>
          </EmptyState>
          <div
            v-if="visibleTasks.length > 0"
            class="workspace-cards workspace-cards--tasks"
            data-slot="module-tasks"
          >
            <section
              v-for="(group, index) in taskGroups"
              :key="group.category === '' ? 'uncategorized' : group.category"
              class="module-task-group"
              :aria-labelledby="`task-category-${index}`"
            >
              <h3 :id="`task-category-${index}`" class="module-task-group__heading">
                <span class="module-task-group__label">{{ group.label }}</span>
                <span class="module-task-group__count">{{ group.tasks.length }}</span>
              </h3>
              <ul class="module-task-grid">
                <li v-for="task in group.tasks" :key="task.uuid" class="module-task-grid__item">
                  <TaskCard
                    :task="task"
                    :board-uuid="boardUuid"
                    :module-uuid="moduleUuid"
                    :selected="task.uuid === selectedTaskUuid"
                  />
                </li>
              </ul>
            </section>
          </div>
          <Button
            v-if="hasMoreTasks"
            variant="outline"
            class="mt-3"
            :disabled="tasksLoading"
            @click="loadMoreTasks"
          >
            {{ tasksLoading ? 'Loading…' : 'Load more' }}
          </Button>
        </template>
      </section>
    </template>
  </PageContainer>
</template>

<style scoped>
/*
 * Dense category groups: category order is the first-seen server order, tasks
 * keep server order, and the grid only reflows columns for available width.
 * Split-pane visibility/columns belong to the workspace route parent.
 */
.module-task-group + .module-task-group {
  margin-top: 1.25rem;
}

.module-task-group__heading {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.625rem;
  color: var(--foreground);
}

.module-task-group__count {
  font-size: 0.8125rem;
  font-weight: 400;
  line-height: 1.25rem;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.module-task-grid {
  display: grid;
  /* Collapse unused tracks: five tasks must not reserve eight empty slots. */
  grid-template-columns: repeat(auto-fit, minmax(10.5rem, 1fr));
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.module-task-grid__item {
  display: grid;
  min-width: 0;
}

/* Count usable content width, so a task pane never gets desktop-wide columns. */
@container module-tasks (min-width: 720px) {
  .module-task-grid {
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  }
}
</style>
