<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { filesApi } from '@/features/files/api'
import { hashAndUploadFile } from '@/features/files/draft'
import { statusLabel } from '@/shared/lib/status'
import type { AdminTask, FileRef, PendingFile } from '@/shared/types/api'

const props = defineProps<{
  boardUuid: string
  moduleUuid: string
  task: AdminTask
}>()

const emit = defineEmits<{ (event: 'changed'): void }>()

const { t } = useI18n()

const files = ref<FileRef[]>([...props.task.attachments])
const uploading = ref(false)
const error = ref<unknown>(null)
const status = ref<string | null>(null)
const inputKey = ref(0)
const deleteTarget = ref<FileRef | null>(null)
const deleting = ref(false)

async function refresh() {
  const fresh = await boardsApi.getAdminTask(props.boardUuid, props.moduleUuid, props.task.uuid)
  files.value = fresh.attachments
  emit('changed')
}

async function onFiles(event: Event) {
  const target = event.target as HTMLInputElement
  const selected = Array.from(target.files ?? [])
  target.value = ''
  inputKey.value += 1
  if (selected.length === 0) return

  uploading.value = true
  error.value = null
  status.value = null
  try {
    for (const file of selected) {
      if (file.size < 1 || file.size > 1_073_741_824) throw new Error(t('studio.attachments.sizeInvalid'))
      const pending: PendingFile = await hashAndUploadFile(
        file,
        (request) =>
          filesApi.adminPresignTaskAttachment(props.boardUuid, props.moduleUuid, props.task.uuid, request),
        (fileUuid) =>
          filesApi.adminCompleteTaskAttachment(
            props.boardUuid,
            props.moduleUuid,
            props.task.uuid,
            fileUuid,
          ),
      )
      status.value = t('studio.attachments.uploaded', { name: pending.filename, status: statusLabel(pending.status) })
      if (pending.status === 'REJECTED') {
        error.value = new Error(
          t('studio.attachments.rejected', {
            reason: pending.rejectionCode ?? t('studio.attachments.rejectedFallback'),
          }),
        )
        break
      }
      // The task attachment endpoint has no per-file status GET. Poll the
      // task resource until the immutable attachment metadata appears.
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await refresh()
        if (files.value.some((item) => item.uuid === pending.uuid)) {
          status.value = t('studio.attachments.ready', { name: pending.filename })
          break
        }
      }
    }
  } catch (caught) {
    error.value = caught
  } finally {
    uploading.value = false
  }
}

async function download(file: FileRef) {
  error.value = null
  try {
    const response = await filesApi.adminDownloadTaskAttachment(
      props.boardUuid,
      props.moduleUuid,
      props.task.uuid,
      file.uuid,
    )
    window.open(response.url, '_blank', 'noopener,noreferrer')
  } catch (caught) {
    error.value = caught
  }
}

async function remove() {
  if (!deleteTarget.value) return
  deleting.value = true
  error.value = null
  try {
    await filesApi.adminDeleteTaskAttachment(
      props.boardUuid,
      props.moduleUuid,
      props.task.uuid,
      deleteTarget.value.uuid,
    )
    deleteTarget.value = null
    await refresh()
  } catch (caught) {
    error.value = caught
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <section class="space-y-3 border border-border p-4" aria-labelledby="task-attachments-heading">
    <div>
      <h2 id="task-attachments-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {{ t('studio.fileAttachments') }}
      </h2>
      <p class="mt-1 text-xs text-muted-foreground">
        {{ t('studio.attachments.intro') }}
      </p>
    </div>
    <ErrorAlert v-if="error" :error="error" :title="t('studio.uploadFailed')" />
    <p v-if="status" class="text-xs text-muted-foreground">{{ status }}</p>
    <LoadingState v-if="uploading" :rows="1" />
    <EmptyState v-if="files.length === 0" :title="t('studio.attachments.empty')" :description="t('studio.attachments.emptyBody')" />
    <div v-else class="space-y-2">
      <div v-for="file in files" :key="file.uuid" class="flex flex-wrap items-center justify-between gap-2 border border-border px-3 py-2 text-sm">
        <span>{{ file.filename }} · {{ t('studio.attachments.bytes', { size: file.size }) }} · {{ file.contentType }}</span>
        <div class="flex gap-1">
          <Button variant="outline" size="sm" @click="download(file)">{{ t('common.download') }}</Button>
          <Button variant="destructive" size="sm" @click="deleteTarget = file">{{ t('common.delete') }}</Button>
        </div>
      </div>
    </div>
    <Input
      :key="inputKey"
      type="file"
      multiple
      :disabled="uploading"
      :aria-label="t('studio.attachments.choose')"
      @change="onFiles"
    />
    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('studio.attachments.deleteTitle')"
      :description="t('studio.attachments.deleteBody')"
      :confirm-label="t('studio.attachments.deleteConfirm')"
      destructive
      :pending="deleting"
      @update:open="(open) => { if (!open) deleteTarget = null }"
      @confirm="remove"
    />
  </section>
</template>