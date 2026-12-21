<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDownIcon, CircleCheckIcon, FlagIcon, LockIcon } from '@lucide/vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import SolveResult from '@/features/boards/components/challenge/SolveResult.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { createIdempotencyKey } from '@/shared/api/idempotency'
import { isApiError, isNetworkError } from '@/shared/api/errors'
import { formatDateTime, formatPoints } from '@/shared/lib/format'
import type { Submission, Task } from '@/shared/types/api'

const props = defineProps<{
  boardUuid: string
  moduleUuid: string
  task: Task
  /** The caller's own submissions for this task (compact collapsible history). */
  submissions?: Submission[]
  historyLoading?: boolean
}>()

const emit = defineEmits<{
  (event: 'submitted', submission: Submission): void
  /**
   * A request whose outcome is unknown (response lost, or the server reports
   * the task was solved concurrently). The parent re-reads authoritative
   * state; the dock never invents a verdict locally.
   */
  (event: 'reconcile'): void
}>()

const { t } = useI18n()

const answer = ref('')
const pending = ref(false)
const fieldError = ref<string | undefined>()
const serverError = ref<unknown>(null)
const rateLimit = ref<{ seconds: number | null } | null>(null)
const networkFailure = ref(false)
const verdict = ref<Submission | null>(null)
/** True while an IME composition is open; Enter then commits text, not the form. */
const composing = ref(false)

/**
 * Holds exactly the previous in-flight attempt. The flag itself is never
 * persisted, logged, shown again, or put in a URL. It exists only so a
 * network retry can reuse the same Idempotency-Key and payload.
 */
let inFlight: { key: string; text: string } | null = null

const supportsFlag = computed(
  () =>
    props.task.type === 'FLAG' &&
    props.task.submission.mode === 'TEXT' &&
    props.task.submission.checker === 'AUTOMATIC',
)
/**
 * The backend's default FLAG text policy is 1..1_000_000 and custom bounds are
 * not persisted in the first slice. Never impose a smaller client-only cap
 * that could reject a flag the backend accepts. Task responses normally carry
 * the policy; the fallback matches the server default exactly.
 */
const SERVER_DEFAULT_FLAG_MAX_LENGTH = 1_000_000
const maxLength = computed(
  () => props.task.submission.text?.maxLength ?? SERVER_DEFAULT_FLAG_MAX_LENGTH,
)
const minLength = computed(() => props.task.submission.text?.minLength ?? 1)
/**
 * The default 1..1_000_000 policy is not useful help, so it is not printed as
 * a constant hint. A hint appears only when the task declares real bounds.
 */
const boundsHint = computed(() =>
  minLength.value === 1 && maxLength.value === SERVER_DEFAULT_FLAG_MAX_LENGTH
    ? undefined
    : t('submissions.boundsHint', { min: minLength.value, max: maxLength.value }),
)
const canSubmit = computed(
  () => supportsFlag.value && (props.task.status === 'AVAILABLE' || props.task.status === 'SOLVED'),
)
const locked = computed(() => props.task.status === 'LOCKED')
/** Only acceptance replaces the composer; a rejection keeps the retry row. */
const acceptedVerdict = computed(() => verdict.value?.status === 'ACCEPTED')

/**
 * One compact authoritative outcome. Points come only from the response,
 * never the task maximum. The composer is replaced by the solved state after
 * an accepted verdict, so acceptance and idleness never stack.
 */
const outcome = computed(() => {
  const current = verdict.value
  if (!current) return null
  if (current.status === 'ACCEPTED') {
    const points = current.scoreAwarded
    if (points === null || points === undefined) return t('submissions.acceptedShort')
    return t('submissions.acceptedWithPoints', { points: formatPoints(points) })
  }
  if (current.status === 'REJECTED') return t('submissions.incorrectRetry')
  return null
})

const outcomeTone = computed(() => {
  if (verdict.value?.status === 'ACCEPTED') return 'text-status-success-ink'
  if (verdict.value?.status === 'REJECTED') return 'text-love'
  return 'text-muted-foreground'
})

function clearFeedback() {
  fieldError.value = undefined
  serverError.value = null
  rateLimit.value = null
  networkFailure.value = false
}

// RF02: authoritative resolution owns the presentation. When the parent's
// read reports the task solved — whether this attempt landed, another tab
// solved it, or a teammate did — every operational failure state is stale:
// no network-error block, no retry offer, no field error next to Solved.
watch(() => props.task.solved, (solved) => {
  if (solved) {
    inFlight = null
    clearFeedback()
    verdict.value = verdict.value?.status === 'ACCEPTED' ? verdict.value : null
  }
})

async function send(text: string, key: string) {
  pending.value = true
  try {
    const submission = await boardsApi.submitTask(
      props.boardUuid,
      props.moduleUuid,
      props.task.uuid,
      key,
      text,
    )
    inFlight = null
    verdict.value = submission
    emit('submitted', submission)
  } catch (caught) {
    if (props.task.solved) {
      // The authoritative read already resolved this task; a late transport
      // failure from an older attempt must not overwrite the solved state.
      inFlight = null
      pending.value = false
      return
    }
    if (isNetworkError(caught)) {
      // The request may have reached the server. Same-key retry is safe, and
      // the parent reconciles authoritative state before the retry is used.
      // The entered value comes back for correction while the outcome is
      // unknown — this is not a rejection and must not look like one.
      networkFailure.value = true
      answer.value = text
      emit('reconcile')
      return
    }
    inFlight = null
    if (isApiError(caught)) {
      if (caught.status === 429) {
        // A rate limit is a domain state, not a generic failure: preserve the
        // entered value and show the server's window inline.
        rateLimit.value = { seconds: caught.retryAfterSeconds }
        answer.value = text
        pending.value = false
        return
      }
      if (caught.code === 'TASK_ALREADY_SOLVED') {
        // Another subject (or a lost response) solved it first. The parent's
        // re-read is authoritative; no local verdict and no unsafe retry.
        verdict.value = null
        emit('submitted', { uuid: '', status: 'ACCEPTED', files: [], createdAt: '' })
        pending.value = false
        return
      }
      fieldError.value = caught.fieldIssue('text')
      // Validation rejected this attempt before acceptance. Keep the editable
      // value for correction, only in memory and never in feedback/history.
      if ([400, 422].includes(caught.status) && answer.value === '') answer.value = text
    }
    serverError.value = caught
  } finally {
    pending.value = false
  }
}

async function submit() {
  // Enter during IME composition commits the composition; it must never
  // submit a half-composed flag (§5).
  if (composing.value) return
  clearFeedback()
  const text = answer.value
  if (!text.trim()) {
    fieldError.value = t('submissions.enterFlag')
    return
  }
  if (text.length < minLength.value) {
    fieldError.value = t('submissions.flagTooShort', { min: minLength.value })
    return
  }
  if (text.length > maxLength.value) {
    fieldError.value = t('submissions.flagTooLong', { max: maxLength.value })
    return
  }

  if (!inFlight || inFlight.text !== text) {
    inFlight = { key: createIdempotencyKey(), text }
  }
  const attempt = inFlight

  // Clear immediately: the submitted answer is never kept in visible state.
  answer.value = ''
  await send(attempt.text, attempt.key)
}

async function retry() {
  if (!inFlight || pending.value) return
  clearFeedback()
  await send(inFlight.text, inFlight.key)
}
</script>

<template>
  <section class="submission-dock" data-slot="submission-dock" aria-labelledby="dock-heading">
    <h2 id="dock-heading" class="dock-heading">
      <template v-if="!task.solved && !acceptedVerdict">
        <FlagIcon aria-hidden="true" class="size-4 shrink-0" />
        {{ t('challenges.dockHeading') }}
      </template>
      <template v-else>
        <CircleCheckIcon aria-hidden="true" class="size-4 shrink-0 text-status-success-ink" />
        {{ t('challenges.solved') }}
      </template>
    </h2>
    <!-- Fix D: the standing solved line is the only check+Solved pair; the
         verdict alert (a fresh acceptance) renders at most once below it. -->

    <p v-if="fieldError" class="dock-field-error" role="status">{{ fieldError }}</p>

    <form v-if="!task.solved && !acceptedVerdict && canSubmit" class="dock-form" novalidate @submit.prevent="submit">
      <input
        id="task-flag"
        v-model="answer"
        name="flag"
        class="dock-input"
        :aria-label="t('submissions.flag')"
        autocomplete="off"
        autocapitalize="none"
        autocorrect="off"
        spellcheck="false"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        :aria-invalid="Boolean(fieldError)"
        :maxlength="maxLength"
        :disabled="pending"
      />
      <button type="submit" class="dock-submit" :disabled="pending || !answer.trim()">
        {{ pending ? t('submissions.submitting') : t('challenges.submitFlag') }}
      </button>
      <p v-if="boundsHint" class="dock-hint">{{ boundsHint }}</p>
    </form>

    <p
      v-else-if="!task.solved && !verdict && !supportsFlag"
      class="dock-note"
    >
      {{ t('challenges.noAutomaticFlag') }}
    </p>
    <p v-else-if="locked && !task.solved && !verdict" class="dock-note" role="status">
      <LockIcon aria-hidden="true" class="size-4 shrink-0" />
      {{ t('challenges.notAvailable') }}
    </p>

    <!-- §7: a fresh acceptance replaces the composer with one persistent
         result strip (real delta, First Blood once within the strip); the
         strip animates only for the submitting tab's fresh verdict — a
         reopen or reconciliation shows it static. -->
    <SolveResult
      v-if="verdict?.status === 'ACCEPTED'"
      :points="verdict.scoreAwarded"
      :first-blood="verdict.firstBlood === true"
    />
    <!-- Rejected verdicts keep the one inline outcome line. -->
    <div
      v-else-if="outcome && !networkFailure"
      data-slot="dock-verdict"
      class="dock-verdict"
      :class="outcomeTone"
      role="status"
    >
      <span>{{ outcome }}</span>
    </div>
    <!-- Server failure: exactly one inline failure surface. -->
    <ErrorAlert v-if="serverError" :error="serverError" :title="t('submissions.submitFailed')" />

    <!-- Unknown outcome / network failure: safe same-key retry. -->
    <div v-if="networkFailure" class="dock-network" role="status">
      <p>{{ t('submissions.networkRetry') }}</p>
      <button type="button" class="dock-retry" :disabled="pending" @click="retry">
        {{ pending ? t('submissions.retrying') : t('submissions.retrySame') }}
      </button>
    </div>

    <!-- Rate limited: domain state with the server's window, value kept. -->
    <p v-if="rateLimit" class="dock-rate-limit" role="status">
      {{
        typeof rateLimit.seconds === 'number' && rateLimit.seconds > 0
          ? t('submissions.rateLimited', { seconds: rateLimit.seconds })
          : t('submissions.rateLimitedUnknown')
      }}
    </p>

    <!-- Compact collapsible submission history: statuses and scores only.
         An empty history is stated honestly instead of being omitted. -->
    <p
      v-if="!submissions?.length && !task.solved && !acceptedVerdict"
      data-slot="dock-history-empty"
      class="dock-history-empty"
    >
      {{ t('submissions.noSubmissions') }}
    </p>
    <details v-else-if="submissions?.length" data-slot="dock-history" class="dock-history">
      <summary>
        <ChevronDownIcon aria-hidden="true" class="dock-history__chevron size-3.5" />
        {{ t('submissions.yourSubmissions', { count: submissions.length }) }}
      </summary>
      <ul>
        <li v-for="submission in submissions" :key="submission.uuid">
          <span class="dock-history__when">{{ formatDateTime(submission.createdAt) }}</span>
          <span class="dock-history__status" :data-status="submission.status">
            {{ submission.status === 'ACCEPTED' ? t('submissions.acceptedShort') : submission.status === 'REJECTED' ? t('submissions.rejected') : t('submissions.waitingReview') }}
          </span>
          <span v-if="submission.scoreAwarded != null" class="dock-history__score">+{{ formatPoints(submission.scoreAwarded) }}</span>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
/*
 * V4 submission dock: a distinct, visibly darker semantic surface with a clear
 * top separator and 20–24px internal padding. One heading with the flag icon,
 * a 44px monospace input with the submit button aligned on the same row, the
 * inline verdict directly below, and a compact collapsible history. No
 * repeated labels, no constant character-limit instructions.
 */
.submission-dock {
  border-top: 1px solid var(--submission-dock-border);
  border-bottom: 1px solid var(--submission-dock-border);
  background-color: var(--submission-dock-bg);
  padding: 1.25rem;
  border-radius: var(--radius);
}

@media (min-width: 640px) {
  .submission-dock {
    padding: 1.5rem;
  }
}

.dock-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.75rem;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--foreground);
}

.dock-form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

@media (min-width: 640px) {
  .dock-form {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.75rem;
  }

  .dock-input {
    flex: 1 1 16rem;
  }

  .dock-submit {
    /* Align the button with the 44px input on the shared row. */
    height: 2.75rem;
  }
}

.dock-input {
  width: 100%;
  height: 2.75rem;
  padding: 0 0.75rem;
  border: 1px solid var(--input);
  border-radius: var(--radius);
  background: var(--background);
  color: var(--foreground);
  font-family: var(--font-mono);
  font-size: 0.875rem;
}

.dock-input:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.dock-input[aria-invalid='true'] {
  border-color: var(--status-error-border);
}

.dock-submit {
  height: 2.75rem;
  padding: 0 1rem;
  border: 1px solid transparent;
  border-radius: var(--radius);
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}

.dock-submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.dock-submit:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.dock-field-error {
  margin: 0 0 0.5rem;
  font-size: 0.8125rem;
  color: var(--status-error-ink);
}

.dock-hint {
  flex-basis: 100%;
  margin: 0;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

.dock-verdict {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  margin-top: 0.75rem;
  font-size: 0.875rem;
  font-weight: 500;
}

.dock-first-blood {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--first-blood-border);
  border-radius: var(--radius);
  background: var(--first-blood-bg);
  color: var(--first-blood);
  font-size: 0.75rem;
  font-weight: 600;
}

.dock-note {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  margin: 0;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.dock-network {
  margin-top: 0.75rem;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
}

.dock-network p {
  margin: 0 0 0.5rem;
}

.dock-retry {
  padding: 0.375rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--foreground);
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}

.dock-retry:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.dock-rate-limit {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: var(--status-attention-ink);
}

.dock-history {
  margin-top: 1rem;
  border-top: 1px solid var(--border);
  padding-top: 0.75rem;
  font-size: 0.8125rem;
}

.dock-history-empty {
  margin: 1rem 0 0;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
  font-size: 0.8125rem;
  color: var(--muted-foreground);
}

.dock-history summary {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  cursor: pointer;
  color: var(--muted-foreground);
}

.dock-history__chevron {
  transition: transform 120ms ease;
}

.dock-history[open] .dock-history__chevron {
  transform: rotate(180deg);
}

@media (prefers-reduced-motion: reduce) {
  .dock-history__chevron {
    transition: none;
  }
}

.dock-history summary:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.dock-history ul {
  margin: 0.5rem 0 0;
  padding: 0;
  list-style: none;
}

.dock-history li {
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  padding: 0.25rem 0;
  color: var(--muted-foreground);
}

.dock-history__when {
  font-variant-numeric: tabular-nums;
}

.dock-history__score {
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}
</style>
