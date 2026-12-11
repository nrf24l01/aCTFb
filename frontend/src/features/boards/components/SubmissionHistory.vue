<script setup lang="ts">
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import StatusPill from '@/components/layout/StatusPill.vue'
import { formatDateTime } from '@/shared/lib/format'
import type { FileRef, Submission } from '@/shared/types/api'

defineProps<{
  submissions: Submission[]
  loading?: boolean
  /** Opt-in only for an authorized manual-report reader, never FLAG history. */
  showSubmittedText?: boolean
}>()

const emit = defineEmits<{
  (event: 'download', submissionUuid: string, file: FileRef): void
}>()
</script>

<template>
  <p v-if="loading" class="text-sm text-muted-foreground">Loading history…</p>
  <!-- One quiet sentence: an empty history is not a panel of its own. -->
  <p
    v-else-if="submissions.length === 0"
    class="text-sm text-muted-foreground"
    data-slot="submission-history-empty"
  >
    No submissions yet.
  </p>
  <div v-else class="overflow-x-auto">
    <Table>
      <caption class="sr-only">Your submissions</caption>
      <TableHeader>
        <TableRow class="border-border hover:bg-transparent">
          <TableHead>When</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Score</TableHead>
          <TableHead>Message</TableHead>
          <TableHead>Files</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="submission in submissions"
          :key="submission.uuid"
          class="border-b border-border"
        >
          <TableCell class="whitespace-nowrap text-xs text-muted-foreground">
            {{ formatDateTime(submission.createdAt) }}
          </TableCell>
          <TableCell><StatusPill :status="submission.status" /></TableCell>
          <TableCell>{{ submission.scoreAwarded ?? '—' }}</TableCell>
          <TableCell class="max-w-md whitespace-normal text-xs text-muted-foreground">
            {{ submission.message || '—' }}
          </TableCell>
          <TableCell class="text-xs">
            <div v-if="submission.files.length === 0" class="text-muted-foreground">—</div>
            <div v-else class="flex flex-col gap-1">
              <button
                v-for="file in submission.files"
                :key="file.uuid"
                class="text-left underline decoration-border underline-offset-4"
                @click="emit('download', submission.uuid, file)"
              >
                {{ file.filename }}
              </button>
            </div>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
    <template v-if="showSubmittedText">
      <details v-for="submission in submissions.filter((item) => item.text)" :key="`${submission.uuid}-text`" class="mt-3">
        <summary class="cursor-pointer py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring">
          Your submitted response · {{ formatDateTime(submission.createdAt) }}
        </summary>
        <p data-slot="submitted-response" class="mt-2 max-w-[80ch] whitespace-pre-wrap break-words text-base leading-[25px]">{{ submission.text }}</p>
      </details>
    </template>
  </div>
</template>
