<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { filesApi } from '@/features/files/api'
import { hasBoardPermission } from '@/features/boards/permissions'
import { createIdempotencyKey } from '@/shared/api/idempotency'
import { isApiError } from '@/shared/api/errors'
import { formatDateTime } from '@/shared/lib/format'
import type {
  AdminSubmission,
  BoardPermissionsResponse,
  FileRef,
  ModuleListItem,
  SubmissionStatus,
} from '@/shared/types/api'

/**
 * Manual review workspace: queue → readable evidence → confirmed verdict.
 *
 * A verdict is never offered next to an unread answer: the reviewer must open a
 * submission, the authoritative reviewer read (`getSubmission`) must succeed,
 * and only then do the decision controls appear. If the evidence read fails the
 * workflow is blocked instead of pretending the answer is visible.
 *
 * The server owns acceptance and scoring. This panel never sends a score, never
 * applies an optimistic award, and refreshes both the queue and the selected
 * submission after a decision or a conflict.
 */
const props = defineProps<{
  boardUuid: string
  modules: ModuleListItem[]
  permissions: BoardPermissionsResponse | null
  canReview: boolean
}>()

const items = ref<AdminSubmission[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const partialError = ref<unknown>(null)
const moduleFilter = ref('all')
const resourceFilter = ref<'all' | 'TASK' | 'PENTEST'>('all')
const statusFilter = ref<SubmissionStatus | 'all'>('PENDING_REVIEW')
type ReviewSource = 'TASK' | 'PENTEST'
const sourcePages = ref<Record<ReviewSource, { offset: number; total: number }>>({
  TASK: { offset: 0, total: 0 }, PENTEST: { offset: 0, total: 0 },
})
const hasMore = computed(() => Object.values(sourcePages.value).some((page) => page.offset < page.total))
let queueToken = 0
let queryIdentity = ''

const selectedUuid = ref<string | null>(null)
const evidence = ref<AdminSubmission | null>(null)
const evidenceLoading = ref(false)
const evidenceError = ref<unknown>(null)
const taskTitle = ref('')
const result = ref<AdminSubmission | null>(null)

const decision = ref<'ACCEPT' | 'REJECT' | null>(null)
const message = ref('')
const pending = ref(false)
const reviewError = ref<unknown>(null)
const conflict = ref<unknown>(null)
const downloadError = ref<unknown>(null)
const downloadingFile = ref<string | null>(null)

const visibleModules = computed(() =>
  props.modules.filter((module) =>
    props.permissions?.modules.some((entry) => entry.moduleUuid === module.uuid) ||
    props.permissions?.permissions.includes('module.submissions.read'),
  ),
)

function moduleName(moduleUuid: string): string {
  return props.modules.find((module) => module.uuid === moduleUuid)?.name ?? `Module ${moduleUuid.slice(0, 8)}`
}

/** Review rights are scoped: a module reviewer cannot decide a sibling module. */
function canReviewModule(moduleUuid: string): boolean {
  if (!props.canReview) return false
  if (!props.permissions) return props.canReview
  if (hasBoardPermission(props.permissions, 'module.submissions.review')) return true
  return props.permissions.modules.some(
    (entry) => entry.moduleUuid === moduleUuid && entry.permissions.includes('module.submissions.review'),
  )
}

function isPendingReview(submission: AdminSubmission | null): boolean {
  return submission?.status === 'PENDING_REVIEW'
}

function load() { return loadQueue(false) }
function loadMore() {
  if (loading.value || !hasMore.value) return
  return loadQueue(true)
}

async function loadQueue(append: boolean) {
  const token = ++queueToken
  const boardUuid = props.boardUuid
  const identity = JSON.stringify([boardUuid, moduleFilter.value, resourceFilter.value, statusFilter.value])
  const sameQuery = identity === queryIdentity
  const sources: ReviewSource[] = resourceFilter.value === 'all' ? ['TASK', 'PENTEST'] : [resourceFilter.value]
  const previous = sourcePages.value
  if (!sameQuery) {
    items.value = []
    sourcePages.value = { TASK: { offset: 0, total: 0 }, PENTEST: { offset: 0, total: 0 } }
    append = false
  }
  queryIdentity = identity
  loading.value = true
  error.value = null
  partialError.value = null
  try {
    const query = {
      limit: 100,
      moduleUuid: moduleFilter.value === 'all' ? undefined : moduleFilter.value,
      status: statusFilter.value === 'all' ? undefined : statusFilter.value,
    }
    const results = await Promise.allSettled(sources.map(async (source) => {
      const applied = sameQuery ? previous[source] : { offset: 0, total: 0 }
      if (append && applied.offset >= applied.total) return { source, items: [] as AdminSubmission[], ...applied }
      let offset = append ? applied.offset : 0
      let total = applied.total
      const collected: AdminSubmission[] = []
      // Refresh the loaded extent after a decision without collapsing the queue.
      const extent = append ? offset + 100 : Math.max(100, applied.offset)
      do {
        const page = await boardsApi.listAdminSubmissions(boardUuid, { ...query, resourceType: source, offset })
        if (token !== queueToken) return { source, items: [], offset, total }
        total = page.total
        if (!page.items.length && offset < total) throw new Error('Could not load the remaining submissions. Try again.')
        collected.push(...page.items)
        offset += page.items.length
        if (!page.items.length) break
      } while (offset < total && offset < extent)
      return { source, items: collected, offset, total }
    }))
    if (token !== queueToken) return
    const fulfilled = results.filter((entry) => entry.status === 'fulfilled')
    if (!fulfilled.length) {
      throw (results.find((entry) => entry.status === 'rejected') as PromiseRejectedResult)?.reason
    }
    const failed = results.find((entry) => entry.status === 'rejected')
    partialError.value = failed?.reason ?? null
    const merged = new Map((append ? items.value : []).map((item) => [item.uuid, item]))
    for (const entry of fulfilled) {
      sourcePages.value[entry.value.source] = { offset: entry.value.offset, total: entry.value.total }
      for (const item of entry.value.items) merged.set(item.uuid, item)
    }
    items.value = [...merged.values()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  } catch (caught) {
    if (token === queueToken) error.value = caught
  } finally {
    if (token === queueToken) loading.value = false
  }
}

let evidenceToken = 0

async function loadEvidence(submissionUuid: string) {
  const token = ++evidenceToken
  evidenceLoading.value = true
  evidenceError.value = null
  evidence.value = null
  taskTitle.value = ''
  try {
    const loaded = await boardsApi.getSubmission(props.boardUuid, submissionUuid)
    if (token !== evidenceToken) return
    evidence.value = loaded
    if (loaded.resourceType === 'TASK' && loaded.taskUuid) {
      try {
        const task = await boardsApi.getTask(props.boardUuid, loaded.moduleUuid, loaded.taskUuid)
        if (token === evidenceToken) taskTitle.value = task.title
      } catch {
        // A withdrawn/deleted task may no longer be readable. Do not invent a
        // title or expose IDs; the authorized submission evidence still stands.
      }
    }
  } catch (caught) {
    if (token !== evidenceToken) return
    evidenceError.value = caught
  } finally {
    if (token === evidenceToken) evidenceLoading.value = false
  }
}

function selectSubmission(submission: AdminSubmission) {
  selectedUuid.value = submission.uuid
  result.value = null
  conflict.value = null
  reviewError.value = null
  decision.value = null
  message.value = ''
  void loadEvidence(submission.uuid)
}

function closeSelection() {
  evidenceToken += 1
  selectedUuid.value = null
  evidence.value = null
  evidenceError.value = null
  evidenceLoading.value = false
  decision.value = null
  message.value = ''
  reviewError.value = null
}

function requestDecision(next: 'ACCEPT' | 'REJECT') {
  reviewError.value = null
  message.value = ''
  decision.value = next
}

function cancelDecision() {
  decision.value = null
  message.value = ''
}

function replaceInQueue(saved: AdminSubmission) {
  items.value = items.value.map((entry) => (entry.uuid === saved.uuid ? saved : entry))
}

async function confirmDecision() {
  if (!decision.value || !evidence.value) return
  const submission = evidence.value
  pending.value = true
  reviewError.value = null
  conflict.value = null
  try {
    const saved = await boardsApi.reviewSubmission(
      props.boardUuid,
      submission.uuid,
      createIdempotencyKey(),
      { decision: decision.value, message: message.value.trim() || null },
    )
    // Only the server response is authoritative: no optimistic award.
    result.value = saved
    evidence.value = saved
    replaceInQueue(saved)
    decision.value = null
    message.value = ''
    await load()
  } catch (caught) {
    decision.value = null
    if (isApiError(caught) && caught.status === 409) {
      // Concurrent review or a non-manual submission: show the server's real
      // state instead of guessing, and re-read both the queue and the evidence.
      conflict.value = caught
      await load()
      await loadEvidence(submission.uuid)
      return
    }
    reviewError.value = caught
  } finally {
    pending.value = false
  }
}

async function download(file: FileRef) {
  if (!selectedUuid.value) return
  downloadError.value = null
  downloadingFile.value = file.uuid
  try {
    // The backend authorizes, scans and expires the URL; the panel only opens it.
    const response = await filesApi.adminDownloadSubmissionFile(props.boardUuid, selectedUuid.value, file.uuid)
    window.open(response.url, '_blank', 'noopener,noreferrer')
  } catch (caught) {
    downloadError.value = caught
  } finally {
    downloadingFile.value = null
  }
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MiB`
}

watch(() => props.boardUuid, () => {
  evidenceToken += 1
  evidence.value = null
  taskTitle.value = ''
  selectedUuid.value = null
  void load()
}, { immediate: true })
onBeforeUnmount(() => { queueToken += 1; evidenceToken += 1 })
</script>

<template>
  <section aria-labelledby="review-heading" class="min-w-0">
    <div class="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
      <div class="min-w-0">
        <h2 id="review-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Submissions review
        </h2>
        <p class="mt-1 max-w-3xl text-xs text-muted-foreground">
          Read the submitted answer and files before accepting or rejecting it.
        </p>
      </div>
      <Button variant="outline" size="sm" :disabled="loading" @click="load">Refresh queue</Button>
    </div>

    <div class="mt-3 flex flex-wrap gap-2">
      <div class="min-w-44">
        <Select v-model="moduleFilter" @update:model-value="load">
          <SelectTrigger aria-label="Filter by module"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All permitted modules</SelectItem>
            <SelectItem v-for="module in visibleModules" :key="module.uuid" :value="module.uuid">{{ module.name }}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div class="min-w-40">
        <Select v-model="resourceFilter" @update:model-value="load">
          <SelectTrigger aria-label="Filter by resource type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Task + Pentest</SelectItem>
            <SelectItem value="TASK">Task only</SelectItem>
            <SelectItem value="PENTEST">Pentest only</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div class="min-w-40">
        <Select v-model="statusFilter" @update:model-value="load">
          <SelectTrigger aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING_REVIEW">Waiting review</SelectItem>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="ACCEPTED">Accepted</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>

    <ErrorAlert v-if="partialError" :error="partialError" title="Some submissions could not be loaded" class="mt-4">
      <p class="mt-1 text-sm">Available results are shown below. The queue may be incomplete.</p>
      <Button variant="outline" class="mt-2" @click="load">Retry</Button>
    </ErrorAlert>
    <div class="review-layout mt-4" :class="{ 'review-layout--detail': Boolean(selectedUuid) }">
      <div class="review-queue min-w-0">
        <LoadingState v-if="loading" :rows="3" />
        <ErrorAlert v-else-if="error" :error="error" title="Could not load submissions">
          <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
        </ErrorAlert>
        <EmptyState
          v-else-if="items.length === 0"
          :title="partialError ? 'No submissions in the available results' : 'Nothing in this queue'"
          description="The queue is scoped to the modules you can read and the status filter above."
        />
        <ul v-else class="review-queue-list">
          <li v-for="submission in items" :key="submission.uuid">
            <button
              type="button"
              class="review-queue-item"
              :class="{ 'review-queue-item--current': selectedUuid === submission.uuid }"
              :aria-current="selectedUuid === submission.uuid ? 'true' : undefined"
              @click="selectSubmission(submission)"
            >
              <span class="flex min-w-0 flex-wrap items-center gap-2">
                <span class="min-w-0 break-words text-sm font-medium">{{ submission.subject.name }}</span>
                <StatusPill :status="submission.status" />
              </span>
              <span class="mt-1 block text-xs text-muted-foreground">
                {{ moduleName(submission.moduleUuid) }} · {{ submission.resourceType === 'PENTEST' ? 'Pentest report' : 'Task submission' }}
              </span>
              <span class="mt-0.5 block text-xs text-muted-foreground">
                {{ formatDateTime(submission.createdAt) }} · {{ submission.files.length }} file(s)
              </span>
            </button>
          </li>
        </ul>
        <p v-if="!loading && !error" class="mt-2 text-xs text-muted-foreground">{{ items.length }} loaded submissions</p>
        <Button v-if="hasMore" variant="outline" class="mt-3" :disabled="loading" @click="loadMore">
          Load more submissions
        </Button>
      </div>

      <div class="review-detail min-w-0">
        <Button variant="ghost" size="sm" class="review-back mb-2" @click="closeSelection">← Back to queue</Button>

        <EmptyState
          v-if="!selectedUuid"
          title="Select a submission"
          description="The answer text and its files appear here, before any decision control."
        />
        <template v-else>
          <LoadingState v-if="evidenceLoading" :rows="4" />
          <div v-else-if="evidenceError" class="space-y-2">
            <ErrorAlert :error="evidenceError" title="Could not read the submission evidence" />
            <p class="text-xs text-muted-foreground">
              The verdict controls stay hidden until the authorized evidence read succeeds.
            </p>
            <Button variant="outline" size="sm" @click="loadEvidence(String(selectedUuid))">Retry evidence read</Button>
          </div>
          <template v-else-if="evidence">
            <div class="space-y-4 border border-border p-4">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="min-w-0">
                  <h3 class="text-base font-semibold">{{ evidence.subject.name }}</h3>
                  <p class="mt-1 text-xs text-muted-foreground">
                    {{ moduleName(evidence.moduleUuid) }}
                    <template v-if="taskTitle"> · {{ taskTitle }}</template>
                    · {{ evidence.resourceType === 'PENTEST' ? 'Pentest report' : 'Task submission' }}
                  </p>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    Submitted {{ formatDateTime(evidence.createdAt) }}
                    <template v-if="evidence.reviewedAt"> · reviewed {{ formatDateTime(evidence.reviewedAt) }}</template>
                  </p>
                </div>
                <StatusPill :status="evidence.status" />
              </div>

              <div>
                <h4 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Submitted answer</h4>
                <div
                  v-if="evidence.text"
                  class="mt-2 max-h-96 max-w-[80ch] overflow-y-auto whitespace-pre-wrap break-words border border-border bg-muted/40 p-3 text-base leading-[25px]"
                >
                  {{ evidence.text }}
                </div>
                <p v-else class="mt-2 text-sm text-muted-foreground">No text answer was submitted.</p>
              </div>

              <div>
                <h4 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Submitted files</h4>
                <p v-if="evidence.files.length === 0" class="mt-2 text-sm text-muted-foreground">No files were submitted.</p>
                <ul v-else class="mt-2 space-y-2">
                  <li
                    v-for="file in evidence.files"
                    :key="file.uuid"
                    class="flex flex-wrap items-center justify-between gap-2 border border-border px-3 py-2"
                  >
                    <span class="min-w-0">
                      <span class="block break-words text-sm">{{ file.filename }}</span>
                      <span class="block text-xs text-muted-foreground">
                        {{ file.contentType }} · {{ fileSize(file.size) }} · sha256 {{ file.sha256.slice(0, 12) }}…
                      </span>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      :disabled="downloadingFile === file.uuid"
                      @click="download(file)"
                    >
                      {{ downloadingFile === file.uuid ? 'Opening…' : 'Download' }}
                    </Button>
                  </li>
                </ul>
                <ErrorAlert v-if="downloadError" :error="downloadError" title="Download failed" class="mt-2" />
              </div>

              <div v-if="evidence.message || evidence.scoreAwarded != null">
                <h4 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Review record</h4>
                <p v-if="evidence.scoreAwarded != null" class="mt-1 text-sm">Awarded {{ evidence.scoreAwarded }} points.</p>
                <p v-if="evidence.message" class="mt-1 whitespace-pre-wrap break-words text-sm">{{ evidence.message }}</p>
              </div>
            </div>

            <div v-if="result" class="mt-3 border border-status-success-border bg-status-success-surface px-4 py-3 text-sm">
              <p class="font-medium">{{ result.status === 'ACCEPTED' ? 'Accepted by the server' : 'Rejected by the server' }}</p>
              <p class="mt-1 text-xs text-muted-foreground">
                Status {{ result.status }}<template v-if="result.scoreAwarded != null"> · {{ result.scoreAwarded }} points awarded</template>.
                The queue was refreshed from the server.
              </p>
            </div>

            <ErrorAlert v-if="conflict" :error="conflict" title="The submission changed on the server" class="mt-3">
              <p class="mt-1 text-xs">
                Another reviewer may have decided it, or the task is checked automatically. The queue and this submission
                were re-read from the server; decide again only if it is still waiting for review.
              </p>
            </ErrorAlert>
            <ErrorAlert v-if="reviewError" :error="reviewError" title="Review failed" class="mt-3" />

            <div
              v-if="canReviewModule(evidence.moduleUuid) && isPendingReview(evidence)"
              class="mt-4 flex flex-wrap gap-2 border-t border-border pt-4"
            >
              <Button @click="requestDecision('ACCEPT')">Accept…</Button>
              <Button variant="outline" @click="requestDecision('REJECT')">Reject…</Button>
            </div>
            <p
              v-else-if="isPendingReview(evidence) && !canReviewModule(evidence.moduleUuid)"
              class="mt-4 text-xs text-muted-foreground"
            >
              You can read this submission but not decide it: reviewing needs the scoped review permission for its module.
            </p>
          </template>
        </template>
      </div>
    </div>

    <Dialog :open="Boolean(decision)" @update:open="(open) => { if (!open) cancelDecision() }">
      <DialogContent class="rounded-none border-border bg-background">
        <DialogHeader>
          <DialogTitle>{{ decision === 'ACCEPT' ? 'Accept this submission?' : 'Reject this submission?' }}</DialogTitle>
          <DialogDescription>
            <template v-if="decision === 'ACCEPT'">
              Accepting awards the configured task points to this participant or team.
            </template>
            <template v-else>
              Rejection closes this submission without an award. The participant keeps the ability to submit again if the
              task allows it.
            </template>
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="confirmDecision">
          <FormField
            label="Review message (optional)"
            for-id="review-message"
            hint="At most 2000 characters. Shown to the participant."
          >
            <Textarea id="review-message" v-model="message" rows="3" maxlength="2000" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="pending" @click="cancelDecision">Cancel</Button>
            <Button type="submit" :disabled="pending">
              {{ pending ? 'Saving…' : decision === 'ACCEPT' ? 'Confirm accept' : 'Confirm reject' }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>

<style scoped>
/*
 * Queue and evidence are one workspace on wide screens and two views on a
 * phone: opening a submission hides the queue, and the Back control returns to
 * it. Decision controls always come after the readable evidence.
 */
.review-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.review-queue-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.review-queue-item {
  display: block;
  width: 100%;
  border: 1px solid var(--border);
  padding: 8px 12px;
  text-align: left;
  color: var(--foreground);
}

.review-queue-item:hover {
  background: var(--muted);
}

.review-queue-item--current {
  border-color: var(--ring);
  background: var(--muted);
}

.review-back {
  display: none;
}

@container workspace (max-width: 999px) {
  .review-layout--detail .review-queue {
    display: none;
  }

  .review-back {
    display: inline-flex;
  }
}

@container workspace (min-width: 1000px) {
  .review-layout {
    grid-template-columns: 320px minmax(0, 1fr);
  }

  .review-back {
    display: none;
  }
}
</style>
