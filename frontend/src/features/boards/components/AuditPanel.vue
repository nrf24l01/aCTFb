<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { formatDateTime } from '@/shared/lib/format'
import type { BoardAuditEvent } from '@/shared/types/api'

const { t } = useI18n()
const props = defineProps<{ boardUuid: string }>()
const items = ref<BoardAuditEvent[]>([])
const loading = ref(true)
const error = ref<unknown>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
    const page = await boardsApi.listBoardAudit(props.boardUuid, { limit: 100 })
    items.value = page.items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

void load()
</script>

<template>
  <section class="border border-border" aria-labelledby="audit-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <h2 id="audit-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('boards.audit.heading') }}</h2>
      <Button variant="outline" size="sm" :disabled="loading" @click="load">{{ t('common.refresh') }}</Button>
    </div>
    <div class="px-4 py-4">
      <LoadingState v-if="loading" :rows="3" />
      <ErrorAlert v-else-if="error" :error="error" :title="t('boards.audit.loadFailed')" />
      <EmptyState v-else-if="items.length === 0" :title="t('boards.audit.empty')" :description="t('boards.audit.emptyBody')" />
      <div v-else class="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow class="border-border hover:bg-transparent">
              <TableHead>{{ t('boards.audit.when') }}</TableHead>
              <TableHead>{{ t('boards.audit.actor') }}</TableHead>
              <TableHead>{{ t('boards.audit.action') }}</TableHead>
              <TableHead>{{ t('boards.audit.resource') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="event in items" :key="event.uuid" class="border-border">
              <TableCell class="whitespace-nowrap text-xs text-muted-foreground">{{ formatDateTime(event.createdAt) }}</TableCell>
              <TableCell>{{ event.actor.username }}</TableCell>
              <TableCell>{{ event.action }}</TableCell>
              <TableCell class="text-xs text-muted-foreground">
                {{ event.resourceType }}<span v-if="event.moduleUuid"> · {{ t('boards.audit.moduleRef', { uuid: event.moduleUuid }) }}</span>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>
  </section>
</template>