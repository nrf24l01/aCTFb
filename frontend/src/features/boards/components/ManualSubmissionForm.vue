<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import FileDraftUploader from '@/features/files/components/FileDraftUploader.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { createIdempotencyKey } from '@/shared/api/idempotency'
import { isApiError, isNetworkError } from '@/shared/api/errors'
import { formatPoints } from '@/shared/lib/format'
import { statusLabel } from '@/shared/lib/status'
import type { Submission, Task } from '@/shared/types/api'

const props = defineProps<{
  boardUuid: string
  moduleUuid: string
  task: Task
  /**
   * The authorized caller's own latest review state from the authoritative
   * history, so a returning participant sees the real state instead of an
   * unexplained empty composer.
   */
  ownReviewStatus?: 'PENDING_REVIEW' | 'REJECTED' | null
}>()

const emit = defineEmits<{ (event: 'submitted', submission: Submission): void }>()

const { t } = useI18n()

const text = ref('')
const pending = ref(false)
const fieldError = ref<string | undefined>()
const serverError = ref<unknown>(null)
const networkFailure = ref(false)
const verdict = ref<Submission | null>(null)
const draftUuid = ref<string | null>(null)
const filesReady = ref(false)
const uploaderKey = ref(0)

let inFlight: { key: string; body: { text?: string; draftUuid?: string } } | null = null

/**
 * Unsaved manual work. The overlay only confirms a dismissal for real content;
 * nothing here is persisted in the browser. `dirty` stays reactive so the
 * overlay can also arm the native unload warning while text is unsaved.
 */
const dirty = computed(() => text.value.trim() !== '' || draftUuid.value !== null)
function isDirty(): boolean {
  return dirty.value
}
defineExpose({ dirty, isDirty })

const mode = computed(() => props.task.submission.mode)
const textPolicy = computed(() => props.task.submission.text)
const filesPolicy = computed(() => props.task.submission.files)
const needsText = computed(() => mode.value === 'TEXT' || mode.value === 'TEXT_AND_FILES' || mode.value === 'TEXT_OR_FILES')
const needsFiles = computed(() => mode.value === 'FILES' || mode.value === 'TEXT_AND_FILES' || mode.value === 'TEXT_OR_FILES')
const textRequired = computed(() => textPolicy.value?.required ?? false)
const filesRequired = computed(() => filesPolicy.value?.required ?? false)
const canSubmit = computed(
  () => props.task.status === 'AVAILABLE' || props.task.status === 'SOLVED',
)

/** One compact outcome line. Review points come only from the response. */
const outcome = computed(() => {
  const current = verdict.value
  if (!current) return null
  if (current.status === 'PENDING_REVIEW') return t('submissions.awaitingReview')
  if (current.status === 'ACCEPTED') {
    const points = current.scoreAwarded
    if (points === null || points === undefined) return t('submissions.acceptedShort')
    return t('submissions.acceptedWithPoints', { points: formatPoints(points) })
  }
  return statusLabel(current.status)
})

const outcomeTone = computed(() => {
  if (verdict.value?.status === 'ACCEPTED') return 'text-status-success-ink'
  if (verdict.value?.status === 'REJECTED') return 'text-love'
  return 'text-gold'
})

/**
 * The resting review state from the authoritative history: a returning
 * participant sees the real review state instead of an unexplained empty
 * composer. A fresh verdict always wins over the resting state.
 */
const restingReviewState = computed<'PENDING_REVIEW' | 'REJECTED' | null>(() => {
  if (verdict.value || props.task.solved) return null
  return props.ownReviewStatus ?? null
})

function validate(): string | undefined {
  if (needsText.value && textRequired.value && !text.value.trim()) return t('submissions.textRequired')
  if (needsText.value && textPolicy.value && text.value.length < textPolicy.value.minLength) {
    return t('submissions.textTooShort', { min: textPolicy.value.minLength })
  }
  if (needsText.value && textPolicy.value && text.value.length > textPolicy.value.maxLength) {
    return t('submissions.textTooLong', { max: textPolicy.value.maxLength })
  }
  if (draftUuid.value && !filesReady.value) {
    return t('submissions.waitForFiles')
  }
  if (needsFiles.value && filesRequired.value && !filesReady.value) {
    return t('submissions.uploadRequired')
  }
  if (needsFiles.value && mode.value === 'FILES' && !draftUuid.value) {
    return t('submissions.uploadOne')
  }
  if (mode.value === 'TEXT_OR_FILES' && !text.value.trim() && !draftUuid.value) {
    return t('submissions.textOrFile')
  }
  return undefined
}

async function send(body: { text?: string; draftUuid?: string }, key: string) {
  pending.value = true
  try {
    const submission = await boardsApi.submitTaskBody(
      props.boardUuid,
      props.moduleUuid,
      props.task.uuid,
      key,
      body,
    )
    inFlight = null
    verdict.value = submission
    text.value = ''
    draftUuid.value = null
    filesReady.value = false
    uploaderKey.value += 1
    emit('submitted', submission)
  } catch (caught) {
    if (isNetworkError(caught)) {
      networkFailure.value = true
      return
    }
    inFlight = null
    if (isApiError(caught)) fieldError.value = caught.fieldIssue('text') || caught.fieldIssue('draftUuid')
    serverError.value = caught
  } finally {
    pending.value = false
  }
}

async function submit() {
  serverError.value = null
  networkFailure.value = false
  fieldError.value = validate()
  if (fieldError.value) return

  const body: { text?: string; draftUuid?: string } = {}
  if (needsText.value && text.value.trim()) body.text = text.value
  if (needsFiles.value && draftUuid.value) body.draftUuid = draftUuid.value
  if (!inFlight || JSON.stringify(inFlight.body) !== JSON.stringify(body)) {
    inFlight = { key: createIdempotencyKey(), body }
  }
  const attempt = inFlight
  await send(attempt.body, attempt.key)
}

async function retry() {
  if (!inFlight || pending.value) return
  await send(inFlight.body, inFlight.key)
}
</script>

<template>
  <section class="space-y-4" aria-labelledby="manual-submit-heading">
    <h2 id="manual-submit-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
      {{ t('submissions.submitForReview') }}
    </h2>
    <div class="space-y-4">
      <!-- V4: a returning participant sees the real review state prominently,
           with the honest resubmission policy, instead of an empty composer. -->
      <Alert
        v-if="restingReviewState === 'PENDING_REVIEW'"
        class="rounded-none border-status-attention-border bg-status-attention-surface"
        data-test="manual-review-state"
      >
        <AlertTitle>{{ t('submissions.pendingTitle') }}</AlertTitle>
        <AlertDescription>
          {{ t('submissions.pendingBody') }}
        </AlertDescription>
      </Alert>
      <Alert
        v-else-if="restingReviewState === 'REJECTED'"
        class="rounded-none border-status-error-border bg-status-error-surface"
        data-test="manual-review-state"
      >
        <AlertTitle>{{ t('submissions.changesTitle') }}</AlertTitle>
        <AlertDescription>
          {{ t('submissions.changesBody') }}
        </AlertDescription>
      </Alert>
      <Alert v-if="outcome" class="border-0 bg-transparent px-0 py-0" :class="outcomeTone">
        <AlertTitle>{{ outcome }}</AlertTitle>
      </Alert>
      <ErrorAlert v-if="serverError" :error="serverError" :title="t('submissions.submitFailed')" />
      <Alert v-if="networkFailure" class="border-0 bg-transparent px-0 py-0">
        <AlertTitle>{{ t('submissions.networkTitle') }}</AlertTitle>
        <AlertDescription>
          {{ t('submissions.manualNetworkBody') }}
          <Button variant="outline" class="mt-3" :disabled="pending" @click="retry">{{ t('submissions.retrySame') }}</Button>
        </AlertDescription>
      </Alert>

      <form v-if="canSubmit" class="space-y-4" novalidate @submit.prevent="submit">
        <FormField
          v-if="needsText"
          :label="t('submissions.textLabel')"
          for-id="manual-submission-text"
          :error="fieldError"
          :hint="textPolicy ? t(textRequired ? 'submissions.textHintRequired' : 'submissions.textHintOptional', { min: textPolicy.minLength, max: textPolicy.maxLength }) : undefined"
        >
          <Textarea
            id="manual-submission-text"
            v-model="text"
            rows="6"
            autocomplete="off"
            class="manual-submission__text"
            :maxlength="textPolicy?.maxLength"
            :disabled="pending"
          />
        </FormField>

        <FileDraftUploader
          v-if="needsFiles && filesPolicy"
          :key="uploaderKey"
          v-model="draftUuid"
          :board-uuid="boardUuid"
          :module-uuid="moduleUuid"
          :task-uuid="task.uuid"
          resource-type="TASK"
          :policy="filesPolicy"
          @ready="filesReady = $event"
        />

        <Button type="submit" :disabled="pending">{{ pending ? t('submissions.submitting') : t('submissions.submitForReview') }}</Button>
      </form>
      <p v-else-if="!task.solved" class="text-sm text-muted-foreground">
        {{ t('submissions.notAccepting') }}
      </p>
    </div>
  </section>
</template>

<style scoped>
/*
 * A written answer needs real room: at least 160px on a phone and 240px on a
 * desktop/overlay, without a fixed height that could clip long text.
 */
.manual-submission__text {
  min-height: 10rem;
}

@media (min-width: 640px) {
  .manual-submission__text {
    min-height: 15rem;
  }
}
</style>