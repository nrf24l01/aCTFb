<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DropletIcon, ExternalLinkIcon } from '@lucide/vue'
import { DialogTitle } from '@/components/ui/dialog'
import type { Task } from '@/shared/types/api'

/**
 * V4 challenge header: the challenge identity, nothing else.
 *
 * Title 24–28px, category exactly once, points clearly visible. Status and
 * type badges are deliberately absent — the grid already communicates state,
 * and repeated badges are a V4 anti-pattern. The standalone link is a native
 * anchor so Ctrl/Cmd-click and middle-click keep the browser's own semantics.
 */
const props = defineProps<{
  task: Task
  /** Canonical standalone URL of the task (native new-tab target). */
  standaloneHref: string
}>()

const { t } = useI18n()
const pointsLabel = computed(() => t('challenges.pointsCount', { count: props.task.points }, props.task.points))

/** The overlay focuses this header's title on open (via the parent's ref). */
const titleElement = ref<HTMLElement | null>(null)
function focus(options?: FocusOptions) {
  titleElement.value?.focus(options ?? { preventScroll: true })
}
defineExpose({ focus })
</script>

<template>
  <header data-slot="challenge-header" class="challenge-header shrink-0 border-b border-border px-5 pb-3 pt-3">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p v-if="task.category" class="challenge-header__category">
          {{ task.category }}
        </p>
        <DialogTitle as-child>
          <h2 ref="titleElement" data-task-heading tabindex="-1" class="challenge-header__title mt-0.5 break-words">
            {{ task.title }}
          </h2>
        </DialogTitle>
        <p class="mt-1 text-sm font-semibold text-foreground tabular-nums">{{ pointsLabel }}</p>
        <p
          v-if="task.firstBloodOwn || task.firstBloodSubjectName"
          data-slot="challenge-first-blood"
          class="challenge-header__first-blood"
        >
          <DropletIcon aria-hidden="true" class="size-3.5 shrink-0" />
          <span v-if="task.firstBloodOwn">{{ t('challenges.firstBloodOwn') }}</span>
          <span v-else-if="task.firstBloodSubjectName">{{ t('challenges.firstBloodBy', { name: task.firstBloodSubjectName }) }}</span>
        </p>
      </div>
      <a
        :href="standaloneHref"
        target="_blank"
        rel="noopener"
        class="challenge-header__standalone shrink-0"
        :aria-label="t('challenges.openNamed', { title: task.title })"
        :title="t('challenges.openNamed', { title: task.title })"
      >
        <ExternalLinkIcon aria-hidden="true" class="size-4" />
        <span class="sr-only sm:not-sr-only sm:text-sm">{{ t('challenges.openTab') }}</span>
      </a>
    </div>
  </header>
</template>

<style scoped>
/*
 * RF01: the dialog chrome owns one absolute close control at the top right.
 * The header explicitly reserves that footprint so the action group can never
 * extend underneath it at any width; the title column shrinks (min-w-0) and
 * long titles wrap instead of pushing the controls.
 */
.challenge-header {
  padding-top: max(0.75rem, env(safe-area-inset-top));
  padding-right: 3.25rem;
}

.challenge-header__category {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted-foreground);
}

/*
 * 24–28px title (1.5rem). The overlay moves focus here on open; it is a
 * heading, not an input, so no focus ring that would read as a text field.
 */
.challenge-header__title {
  font-size: 1.5rem;
  line-height: 1.9rem;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.challenge-header__title:focus,
.challenge-header__title:focus-visible {
  outline: none;
}

.challenge-header__first-blood {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  margin-top: 0.375rem;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--first-blood-border);
  border-radius: var(--radius);
  background: var(--first-blood-bg);
  color: var(--first-blood);
  font-size: 0.75rem;
  font-weight: 600;
}

.challenge-header__standalone {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--muted-foreground);
}

.challenge-header__standalone:hover {
  color: var(--foreground);
}

.challenge-header__standalone:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
</style>
