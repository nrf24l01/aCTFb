<script setup lang="ts">
import { MoreHorizontalIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { studioTaskPublication } from '@/features/admin/studio/task-list'
import type { AdminTask } from '@/shared/types/api'

/**
 * The single row action menu.
 *
 * It is the installed shadcn-vue/reka DropdownMenu, so the content is portaled
 * above the dense table and can never be clipped by an overflow container on a
 * phone. The ellipsis is the only per-row control; publishing, attachments and
 * deletion are separate actions and each consequential one asks for
 * confirmation before any request is sent.
 */
const props = defineProps<{
  task: AdminTask
  canManageTasks: boolean
}>()

const emit = defineEmits<{
  (event: 'publish'): void
  (event: 'unpublish'): void
  (event: 'files'): void
  (event: 'delete'): void
}>()

const { t } = useI18n()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="ghost"
        size="icon"
        class="size-11 shrink-0 md:size-8"
        :aria-label="t('studio.taskList.moreFor', { title: props.task.title })"
        :data-studio-task-menu="props.task.uuid"
      >
        <MoreHorizontalIcon aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-52">
      <p class="px-2 py-1.5 text-xs text-muted-foreground">
        {{ studioTaskPublication(props.task, t).label }}
      </p>
      <DropdownMenuSeparator />
      <template v-if="props.canManageTasks">
        <DropdownMenuItem v-if="props.task.visible" @select="emit('unpublish')">
          {{ t('studio.taskList.unpublish') }}
        </DropdownMenuItem>
        <DropdownMenuItem v-else @select="emit('publish')">{{ t('studio.taskList.publish') }}</DropdownMenuItem>
        <DropdownMenuItem @select="emit('files')">{{ t('studio.taskList.attachments') }}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" @select="emit('delete')">
          {{ t('studio.taskList.deleteTask') }}
        </DropdownMenuItem>
      </template>
      <p v-else class="px-2 py-1.5 text-xs text-muted-foreground">
        {{ t('studio.taskList.locked') }}
      </p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
