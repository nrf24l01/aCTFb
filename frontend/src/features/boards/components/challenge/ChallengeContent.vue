<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { renderMarkdown } from '@/shared/lib/markdown'
import { formatBytes } from '@/shared/lib/format'
import type { FileRef, Task } from '@/shared/types/api'

/**
 * V4 challenge content: the readable challenge itself.
 *
 * Markdown paragraphs and headings, code blocks with Copy, tables, images,
 * attachments and connection/runtime information. The markdown is sanitized by
 * `renderMarkdown`; code copy fidelity is covered by its own tests.
 */
const props = defineProps<{
  task: Task
}>()

const emit = defineEmits<{
  (event: 'download', file: FileRef): void
}>()

const { t } = useI18n()
const description = computed(() => renderMarkdown(props.task.description ?? ''))
</script>

<template>
  <div data-slot="challenge-content" class="challenge-content space-y-6">
    <section :aria-label="t('challenges.taskDescription')">
      <!-- Sanitised by renderMarkdown. -->
      <article class="markdown-body challenge-content__prose space-y-3 text-base" v-html="description" />
      <p v-if="!task.description" class="text-sm text-muted-foreground">{{ t('challenges.noDescription') }}</p>
    </section>

    <section v-if="task.attachments.length > 0" class="space-y-3" aria-labelledby="attachments-heading">
      <h2 id="attachments-heading" class="challenge-content__microheading">
        {{ t('challenges.taskFiles') }}
      </h2>
      <ul class="space-y-2">
        <li v-for="file in task.attachments" :key="file.uuid" class="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span class="min-w-0">
            <span class="font-medium break-words">{{ file.filename }}</span>
            <span class="ml-2 text-xs text-muted-foreground">{{ formatBytes(file.size) }}</span>
          </span>
          <Button variant="outline" size="sm" @click="emit('download', file)">{{ t('common.download') }}</Button>
        </li>
      </ul>
    </section>

    <slot name="runtime" />
  </div>
</template>

<style scoped>
/* Prose stays within the comfortable reading measure; code and tables scroll
   inside their own contained regions (V3 rules carried over). */
.challenge-content__prose {
  max-width: 80ch;
}

.challenge-content__microheading {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted-foreground);
}
</style>
