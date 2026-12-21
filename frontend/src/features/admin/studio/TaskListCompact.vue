<script setup lang="ts">
import StudioTaskMenu from '@/features/admin/studio/StudioTaskMenu.vue'
import { useI18n } from 'vue-i18n'
import { studioTaskEditPath, studioTaskMeta } from '@/features/admin/studio/task-list'
import type { AdminTask } from '@/shared/types/api'

/**
 * Phone composition of the same rows: a genuine list with a wrapping title
 * link, one metadata line and a single trailing 44px menu — never a
 * horizontally cropped table. The menu is portaled, so it cannot be clipped by
 * this container, and a long title grows the row instead of being cut.
 */
const props = defineProps<{
  tasks: AdminTask[]
  boardUuid: string
  moduleUuid: string
  canManageTasks: boolean
}>()

const emit = defineEmits<{
  (event: 'publish', task: AdminTask): void
  (event: 'unpublish', task: AdminTask): void
  (event: 'files', task: AdminTask): void
  (event: 'delete', task: AdminTask): void
}>()

const { t } = useI18n()

function editPath(task: AdminTask): string {
  return studioTaskEditPath(props.boardUuid, props.moduleUuid, task.uuid)
}
</script>

<template>
  <ul class="divide-y divide-border md:hidden" data-slot="studio-task-list">
    <li
      v-for="task in tasks"
      :key="task.uuid"
      class="flex min-h-16 items-start gap-2 px-3 py-3"
      :data-task-uuid="task.uuid"
    >
      <div class="min-w-0 flex-1">
        <RouterLink
          :to="editPath(task)"
          class="block break-words text-sm font-medium leading-5 underline decoration-transparent underline-offset-4 hover:decoration-border focus-visible:decoration-border"
        >
          {{ task.title }}
        </RouterLink>
        <p class="mt-1 break-words text-xs leading-4 text-muted-foreground">{{ studioTaskMeta(task, t) }}</p>
      </div>
      <StudioTaskMenu
        v-if="canManageTasks"
        :task="task"
        :can-manage-tasks="canManageTasks"
        @publish="emit('publish', task)"
        @unpublish="emit('unpublish', task)"
        @files="emit('files', task)"
        @delete="emit('delete', task)"
      />
    </li>
  </ul>
</template>
