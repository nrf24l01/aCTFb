<script setup lang="ts">
import { CircleCheckIcon, CircleDashedIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import StudioTaskMenu from '@/features/admin/studio/StudioTaskMenu.vue'
import {
  studioTaskEditPath,
  studioTaskPointsLabel,
  studioTaskPublication,
} from '@/features/admin/studio/task-list'
import { taskTypeLabel } from '@/features/boards/format'
import type { AdminTask } from '@/shared/types/api'

/**
 * Dense desktop table for the selected module.
 *
 * Columns are the ones the data actually supports: the title is the editor
 * link, category and points are readable at a glance, publication state is text
 * plus icon, and every mutation sits behind one ellipsis so no row stacks
 * buttons. Long titles wrap and grow the row instead of being clipped.
 */
const props = defineProps<{
  tasks: AdminTask[]
  boardUuid: string
  moduleUuid: string
  canManageTasks: boolean
  showType: boolean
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

function categoryLabel(task: AdminTask): string {
  const parts = [task.category || t('studio.taskList.noCategory')]
  if (props.showType) parts.push(taskTypeLabel(task.type, t))
  return parts.join(' · ')
}
</script>

<template>
  <div class="hidden md:block" data-slot="studio-task-table">
    <!-- Fixed layout needs an explicit width: without one the unspecified Title
     column collapses and its content overlays the Actions button, breaking
     pointer hit-testing on the row menu. -->
    <Table class="table-fixed w-full">
      <TableHeader>
        <TableRow class="h-10 border-border hover:bg-transparent">
          <TableHead class="px-3">{{ t('studio.title') }}</TableHead>
          <TableHead class="hidden w-[150px] px-3 xl:table-cell">{{ t('studio.category') }}</TableHead>
          <TableHead class="w-[84px] px-3 text-right">{{ t('studio.points') }}</TableHead>
          <TableHead class="w-[112px] px-3">{{ t('studio.taskList.state') }}</TableHead>
          <TableHead class="w-[56px] px-2 text-right">
            <span class="sr-only">{{ t('admin.actions') }}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="task in tasks"
          :key="task.uuid"
          class="h-11 border-border align-top hover:bg-muted/50"
          :data-task-uuid="task.uuid"
        >
          <TableCell class="min-w-0 whitespace-normal px-3 py-2 align-middle">
            <RouterLink
              :to="editPath(task)"
              class="break-words font-medium leading-5 underline decoration-transparent underline-offset-4 hover:decoration-border focus-visible:decoration-border"
            >
              {{ task.title }}
            </RouterLink>
            <span class="mt-0.5 block text-xs leading-4 text-muted-foreground xl:hidden">
              {{ categoryLabel(task) }} · {{ studioTaskPointsLabel(task.points, t) }} ·
              {{ studioTaskPublication(task, t).label }}
            </span>
          </TableCell>
          <TableCell class="hidden w-[150px] whitespace-normal px-3 py-2 align-middle text-sm text-muted-foreground xl:table-cell">
            <span class="break-words">{{ categoryLabel(task) }}</span>
          </TableCell>
          <TableCell class="w-[84px] px-3 py-2 text-right align-middle text-sm tabular-nums">
            {{ task.points }}
          </TableCell>
          <TableCell class="w-[112px] px-3 py-2 align-middle">
            <span class="inline-flex items-center gap-1.5 text-sm">
              <CircleCheckIcon
                v-if="task.visible"
                aria-hidden="true"
                class="size-3.5 shrink-0 text-status-success-ink"
              />
              <CircleDashedIcon v-else aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
              {{ studioTaskPublication(task, t).label }}
            </span>
          </TableCell>
          <TableCell class="w-[56px] px-2 py-1 text-right align-middle">
            <div v-if="canManageTasks" class="flex justify-end">
              <StudioTaskMenu
                :task="task"
                :can-manage-tasks="canManageTasks"
                @publish="emit('publish', task)"
                @unpublish="emit('unpublish', task)"
                @files="emit('files', task)"
                @delete="emit('delete', task)"
              />
            </div>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</template>
