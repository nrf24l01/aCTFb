<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import { moduleFormatLabel } from '@/features/boards/format'
import TaskCard from '@/features/boards/components/TaskCard.vue'
import TaskProgress from '@/features/boards/components/TaskProgress.vue'
import { useModuleTasks } from '@/features/boards/useModuleTasks'
import { scheduleSummary } from '@/features/boards/boardPresentation'
import { renderMarkdown } from '@/shared/lib/markdown'

const { t } = useI18n()
const route = useRoute()
const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))
// The workspace route carries the open task as `?task=<uuid>`. The grid itself
// never depends on it, so a missing query is a normal module view.
const selectedTaskUuid = computed(() => {
  const value = route.query.task
  return typeof value === 'string' && value.length > 0 ? value : null
})

const {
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
  if (completion.value === 'SOLVED') return t('boards.modulePage.noSolved')
  if (completion.value === 'UNSOLVED') return t('boards.modulePage.noUnsolved')
  return t('boards.modulePage.noTasks')
})
const emptyDescription = computed(() =>
  completion.value === 'ALL' ? t('boards.modulePage.emptyBody') : undefined,
)
const searchEmptyDescription = computed(() =>
  hasMoreTasks.value
    ? t('boards.modulePage.searchEmptyMore')
    : t('boards.modulePage.searchEmptyLoaded'),
)
const taskCountLabel = computed(() => {
  if (searchActive.value) {
    return hasMoreTasks.value
      ? t(
          'boards.modulePage.countSearchMore',
          { shown: visibleTasks.value.length, count: tasks.value.length },
          tasks.value.length,
        )
      : t(
          'boards.modulePage.countSearch',
          { shown: visibleTasks.value.length, count: tasks.value.length },
          tasks.value.length,
        )
  }
  if (hasMoreTasks.value) {
    return t(
      'boards.modulePage.count',
      { shown: tasks.value.length, count: tasksTotal.value },
      tasksTotal.value,
    )
  }
  return ''
})
const scheduleLabel = computed(() =>
  module.value ? scheduleSummary({ startsAt: module.value.startsAt, endsAt: module.value.endsAt }, t) : '',
)

/**
 * A long authored module description stays readable but must not push the first
 * category below the compact header. It is only clamped when it is genuinely
 * long, and the full text stays in the DOM for assistive technology.
 */
const DESCRIPTION_CLAMP_LENGTH = 240
const descriptionLong = computed(() => (module.value?.description ?? '').length > DESCRIPTION_CLAMP_LENGTH)
const descriptionClamped = ref(true)

/** Stable, identity-based anchor id: a rename or reorder keeps the section addressable. */
function categoryAnchorId(category: string): string {
  const base = (category.trim() === '' ? 'uncategorized' : category)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'category'
  let hash = 0x811c9dc5
  for (let index = 0; index < category.length; index += 1) {
    hash ^= category.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `task-category-${base}-${hash.toString(16).padStart(8, '0')}`
}

const categoryAnchors = computed(() =>
  taskGroups.value.map((group) => ({ ...group, id: categoryAnchorId(group.category) })),
)
const activeCategory = ref('')
let observer: IntersectionObserver | null = null
let disposed = false

function stopObserving() {
  observer?.disconnect()
  observer = null
}

async function observeCategories() {
  stopObserving()
  activeCategory.value = categoryAnchors.value[0]?.id ?? ''
  if (disposed || typeof IntersectionObserver === 'undefined') return
  await nextTick()
  if (disposed) return
  observer = new IntersectionObserver(
    (entries) => {
      const visible = new Set(entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target.id))
      const first = categoryAnchors.value.find((anchor) => visible.has(anchor.id))
      if (first) activeCategory.value = first.id
    },
    // Account for the participant shell plus the sticky category row.
    { rootMargin: '-104px 0px -70% 0px', threshold: 0 },
  )
  for (const anchor of categoryAnchors.value) {
    const element = document.getElementById(anchor.id)
    if (element) observer.observe(element)
  }
}

watch(
  () => categoryAnchors.value.map((anchor) => anchor.id).join('|'),
  () => void observeCategories(),
  { flush: 'post', immediate: true },
)
onBeforeUnmount(() => {
  disposed = true
  stopObserving()
})

/** A category anchor jumps; it never filters or hides the other categories. */
function jumpToCategory(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
  target.focus({ preventScroll: true })
}

// The persistent workspace refreshes only the affected module/progress; it does
// not need to know task types any more because there is no split pane.
defineExpose({ refreshProgress })
</script>

<template>
  <PageContainer fluid>
    <LoadingState v-if="loading" :rows="5" />

    <ErrorAlert v-else-if="error" :error="error" :title="t('boards.modulePage.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
    </ErrorAlert>

    <template v-else-if="module">
      <!-- Board and module context belong to the participant shell; a second
           backlink here would duplicate it and push the grid below the fold. -->
      <header class="module-header max-sm:mt-1">
        <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div class="min-w-0">
            <h1
              data-module-heading
              tabindex="-1"
              class="module-header__title text-[22px] font-semibold leading-[26px] tracking-tight break-words md:text-[28px] md:leading-[34px]"
            >
              {{ module.name }}
            </h1>
            <div
              v-if="module.status !== 'ACTIVE' || showFormatLabel || scheduleLabel"
              class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
            >
              <StatusPill v-if="module.status !== 'ACTIVE'" :status="module.status" />
              <span v-if="showFormatLabel">{{ moduleFormatLabel(module.type, module.allowedTaskTypes, t) }}</span>
              <span v-if="scheduleLabel">{{ scheduleLabel }}</span>
            </div>
          </div>
          <div v-if="moduleProgress" class="min-w-0 shrink-0 sm:w-56">
            <TaskProgress
              :solved-tasks="moduleProgress.solvedTasks"
              :total-tasks="moduleProgress.totalTasks"
              :label="t('boards.overview.taskProgress')"
              compact
            />
          </div>
        </div>

        <div v-if="module.description" class="mt-1 max-w-3xl text-[13px] leading-5 text-muted-foreground">
          <!-- Sanitised by renderMarkdown; description-only, same subtitle slot. -->
          <div
            class="markdown-body markdown-body-inline module-header__description"
            :class="{ 'module-header__description--clamped': descriptionLong && descriptionClamped }"
            v-html="renderMarkdown(module.description)"
          />
          <button
            v-if="descriptionLong"
            type="button"
            class="mt-1 text-xs underline underline-offset-4"
            :aria-expanded="!descriptionClamped"
            @click="descriptionClamped = !descriptionClamped"
          >
            {{ descriptionClamped ? t('boards.modulePage.showFull') : t('boards.modulePage.showLess') }}
          </button>
        </div>
      </header>

      <Alert v-if="isPreview" class="mb-4 mt-3 rounded-none border-gold/60 bg-black">
        <AlertTitle>{{ t('boards.organizerPreviewShort') }}</AlertTitle>
        <AlertDescription>
          {{ t('boards.modulePage.previewBody') }}
        </AlertDescription>
      </Alert>

      <section v-if="isPentest" class="mb-6 mt-4 space-y-3" aria-labelledby="pentest-heading">
        <h2 id="pentest-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {{ t('boards.modulePage.pentest') }}
        </h2>
        <p class="text-sm text-muted-foreground">
          {{ t('boards.modulePage.pentestBody') }}
        </p>
        <Button as-child>
          <RouterLink :to="`/boards/${boardUuid}/modules/${moduleUuid}/pentest`">{{ t('boards.modulePage.openPentest') }}</RouterLink>
        </Button>
      </section>

      <section v-if="!isPentest" class="mt-1" aria-labelledby="tasks-heading">
        <h2 id="tasks-heading" class="sr-only">
          {{ t('boards.tasksWord') }}
        </h2>
        <EmptyState
          v-if="tasksUnavailable"
          :title="isPreview ? t('boards.modulePage.previewOnly') : t('boards.modulePage.joinToView')"
          :description="
            isPreview
              ? t('boards.modulePage.previewOnlyBody')
              : t('boards.modulePage.joinToViewBody')
          "
        />
        <template v-else>
          <div class="module-toolbar">
            <Input
              v-if="tasks.length > 0"
              v-model="searchQuery"
              type="search"
              class="h-9 w-full max-w-xs max-sm:h-10 max-sm:min-w-0 max-sm:flex-1"
              :aria-label="t('boards.modulePage.searchLabel')"
              :placeholder="t('boards.modulePage.searchPlaceholder')"
            />
            <div
              v-if="showTaskControls"
              class="flex flex-wrap gap-1"
              role="group"
              :aria-label="t('boards.modulePage.filterLabel')"
            >
              <button
                v-for="option in filterOptions"
                :key="option.value"
                type="button"
                class="h-9 min-w-11 border border-transparent px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-sm:h-10"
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
            <p
              v-if="taskCountLabel"
              class="text-xs text-muted-foreground"
              data-slot="task-count"
            >
              {{ taskCountLabel }}
            </p>
          </div>

          <nav
            v-if="categoryAnchors.length > 1"
            class="module-categories"
            :aria-label="t('boards.modulePage.categoriesLabel')"
            data-slot="category-anchors"
          >
            <a
              v-for="anchor in categoryAnchors"
              :key="anchor.id"
              :href="`#${anchor.id}`"
              class="module-categories__link"
              :class="{ 'module-categories__link--active': activeCategory === anchor.id }"
              :aria-current="activeCategory === anchor.id ? 'true' : undefined"
              @click.prevent="jumpToCategory(anchor.id)"
            >
              <span class="module-categories__label">{{ anchor.label }}</span>
              <!-- RF14: solved/total per category from the authorized loaded
                   scope; filtering narrows rows but never the denominator. -->
              <span class="module-categories__count">
                {{ anchor.tasks.filter((task) => task.solved).length }}/{{ anchor.tasks.length }}
              </span>
            </a>
          </nav>

          <LoadingState v-if="tasksLoading && tasks.length === 0" :rows="3" />
          <ErrorAlert v-if="tasksError" :error="tasksError" :title="t('boards.modulePage.loadTasksFailed')">
            <Button variant="ghost" class="mt-2" @click="retryTasks">{{ t('common.retry') }}</Button>
          </ErrorAlert>
          <EmptyState
            v-if="!tasksLoading && !tasksError && tasks.length === 0 && !searchActive"
            :title="emptyTitle"
            :description="emptyDescription"
          >
            <Button v-if="completion !== 'ALL'" variant="outline" @click="clearFilters">
              {{ t('boards.modulePage.showAll') }}
            </Button>
          </EmptyState>
          <EmptyState
            v-else-if="!tasksLoading && !tasksError && visibleTasks.length === 0"
            :title="t('boards.modulePage.noMatching')"
            :description="searchEmptyDescription"
          >
            <Button variant="outline" @click="clearFilters">{{ t('boards.modulePage.clearSearch') }}</Button>
          </EmptyState>
          <div
            v-if="visibleTasks.length > 0"
            class="workspace-cards workspace-cards--tasks"
            data-slot="module-tasks"
          >
            <section
              v-for="group in categoryAnchors"
              :key="group.id"
              class="module-task-group"
              :aria-labelledby="group.id"
            >
              <h3 :id="group.id" tabindex="-1" class="module-task-group__heading">
                <span class="module-task-group__label">{{ group.label }}</span>
                <span class="module-task-group__count">{{ group.tasks.length }}</span>
                <span class="sr-only">{{ t('boards.tasksWord') }}</span>
                <span
                  class="module-task-group__progress"
                  data-slot="category-progress"
                  :aria-label="t('boards.modulePage.categoryProgressLabel', {
                    solved: group.tasks.filter((task) => task.solved).length,
                    total: group.tasks.length,
                    category: group.label,
                  })"
                >
                  {{ t('boards.modulePage.categoryProgress', {
                    solved: group.tasks.filter((task) => task.solved).length,
                    total: group.tasks.length,
                  }) }}
                </span>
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
            {{ tasksLoading ? t('common.loading') : t('boards.loadMore') }}
          </Button>
        </template>
      </section>
    </template>
  </PageContainer>
</template>

<style scoped>
/*
 * Compact module header: the first category heading must stay near the top at
 * 1440x900, so the title owns 28/34 and the progress group shares its row
 * instead of stacking above the grid.
 *
 * The header itself adds no padding and no rule: the participant shell already
 * separates board and module context, and a second divider pushed the first
 * category below the compact-header gate. Vertical rhythm comes from the
 * toolbar and the category row; no type size or content is reduced.
 */

.module-header__title:focus,
.module-header__title:focus-visible {
  outline: none;
}

.module-header__description--clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.module-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  margin-bottom: 0.25rem;
}

/*
 * Category anchors jump; they never filter. The row is sticky under the
 * participant shell (3.5rem) so long modules keep the navigator reachable.
 */
.module-categories {
  position: sticky;
  top: 3.5rem;
  z-index: 10;
  display: flex;
  gap: 0.25rem;
  margin: 0 -0.25rem 0.375rem;
  padding: 0 0.25rem;
  overflow-x: auto;
  background-color: var(--background);
  scrollbar-width: thin;
}

.module-categories__link {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.375rem;
  /* Phone keeps a comfortable touch target; desktop density trims the row. */
  min-height: 2.25rem;
  padding: 0 0.625rem;
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  white-space: nowrap;
}

.module-categories__link:hover {
  background-color: var(--muted);
  color: var(--foreground);
}

.module-categories__link:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.module-categories__link--active {
  border-color: var(--border);
  background-color: var(--secondary);
  color: var(--foreground);
}

.module-categories__count {
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

@media (min-width: 640px) {
  .module-categories__link {
    min-height: 2rem;
  }
}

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
  scroll-margin-top: 6.5rem;
}

.module-task-group__progress {
  margin-left: auto;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.module-task-group__heading:focus,
.module-task-group__heading:focus-visible {
  outline: none;
}

.module-task-group__count {
  font-size: 0.8125rem;
  font-weight: 400;
  line-height: 1.25rem;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

/*
 * Dense tiles: one compact list column at 320px, two from 390px, and six at
 * 1440. The column count comes from the 148px/224px minimum, not from the
 * widest allowed track, so the row fills the usable width instead of leaving a
 * gutter. `1fr` caps growth around 224–250px on ultrawide widths and keeps the
 * last row from stretching.
 */
.module-task-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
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
    grid-template-columns: repeat(auto-fill, minmax(224px, 1fr));
  }
}
</style>
