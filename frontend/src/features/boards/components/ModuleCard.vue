<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import StatusPill from '@/components/layout/StatusPill.vue'
import TaskProgress from '@/features/boards/components/TaskProgress.vue'
import { moduleFormatLabel } from '@/features/boards/format'
import { moduleWorkspacePath } from '@/features/boards/boardPresentation'
import type { ModuleListItem } from '@/shared/types/api'

const props = defineProps<{ module: ModuleListItem }>()

const { t } = useI18n()
</script>

<template>
  <RouterLink
    :to="moduleWorkspacePath(props.module)"
    class="flex min-h-14 flex-col gap-1 rounded-[var(--radius)] border border-border bg-card px-3 py-2.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  >
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <h3 class="min-w-0 break-words text-sm font-semibold">{{ module.name }}</h3>
      <StatusPill v-if="module.status !== 'ACTIVE'" :status="module.status" />
    </div>
    <p class="text-xs text-muted-foreground">{{ moduleFormatLabel(module.type, module.allowedTaskTypes, t) }}</p>
    <div v-if="module.taskProgress && module.preview !== true" class="mt-1">
      <TaskProgress
        :solved-tasks="module.taskProgress.solvedTasks"
        :total-tasks="module.taskProgress.totalTasks"
        :label="t('boards.modulePage.taskProgressFor', { name: module.name })"
      />
    </div>
  </RouterLink>
</template>
