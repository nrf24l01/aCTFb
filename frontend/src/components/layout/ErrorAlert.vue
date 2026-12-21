<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  isApiError,
  isMalformedResponseError,
  isNetworkError,
  isTimeoutError,
  normalizeError,
} from '@/shared/api/errors'
import { translateApiError } from '@/shared/i18n/errors'

/**
 * One safe failure surface for a request, a section load or an action.
 *
 * - Cancellation renders nothing: an aborted request is not an error.
 * - API, network and timeout failures are localized from the stable error code
 *   (§8.6): raw server prose is never parsed or echoed. A message the owning
 *   feature authored itself (local validation, a caller-owned catalog string)
 *   is still data and stays visible. The normalizer supplies the kind, the
 *   reference and the Retry-After value.
 * - Tone follows the failure kind, so a rate limit or a missing record is not
 *   painted as a critical outage.
 * - `context` is a short verb phrase ("save changes") used only when the server
 *   sent no safe message, so unknown envelopes still read as an operation.
 */
const props = defineProps<{
  error: unknown
  title?: string
  context?: string
  /** Catalog copy a caller owns (for example an auth-specific wording). */
  message?: string
}>()

const { t } = useI18n()

const feedback = computed(() => normalizeError(props.error, props.context))

/** A failure our own code raised, not an envelope from the server. */
const ownsLocalText = computed(() => {
  const error = props.error
  return Boolean(error) && error instanceof Error &&
    !isApiError(error) && !isNetworkError(error) && !isTimeoutError(error) &&
    !isMalformedResponseError(error)
})

/**
 * Localized code-driven text. `translateApiError` appends the support
 * reference itself; the dedicated line below already renders it, so the suffix
 * is trimmed to keep exactly one visible reference.
 */
const message = computed(() => {
  // Local failures carry app-authored copy; envelopes carry an untrusted
  // server message that must never reach the UI as prose.
  const source = props.message ?? (ownsLocalText.value ? feedback.value.message : undefined)
  const text = source ?? translateApiError(props.error)
  const reference = feedback.value.reference
  if (!reference) return text
  const suffix = t('errors.supportReference', { reference })
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length).trimEnd() : text
})

const visible = computed(() => !feedback.value.cancelled)

const tone = computed(() => {
  // A renewed session is a "do it again" state, not a failure.
  if (feedback.value.requiresUserAction) return 'attention'
  switch (feedback.value.kind) {
    case 'forbidden':
    case 'not_found':
      return 'neutral'
    case 'rate_limited':
    case 'timeout':
    case 'network':
      return 'attention'
    default:
      return 'error'
  }
})

const palette = computed(() => ({
  borderColor: `var(--status-${tone.value}-border)`,
  backgroundColor: `var(--status-${tone.value}-surface)`,
  color: `var(--status-${tone.value}-ink)`,
}))

const heading = computed(() => {
  if (props.title) return props.title
  if (feedback.value.requiresUserAction) return t('common.errors.sessionRenewed')
  return defaultTitle(feedback.value.kind)
})

/**
 * A real failure is announced assertively; a permission/absence state is a
 * polite status. The Alert primitive defaults to `role="alert"`, so the
 * fallthrough attribute here deliberately overrides it.
 */
const role = computed(() => (tone.value === 'neutral' ? 'status' : 'alert'))

function defaultTitle(kind: string): string {
  switch (kind) {
    case 'unauthenticated':
      return t('common.errors.signInAgain')
    case 'forbidden':
      return t('common.errors.notPermitted')
    case 'not_found':
      return t('common.errors.notAvailable')
    case 'rate_limited':
      return t('common.errors.tooManyAttempts')
    case 'network':
      return t('common.errors.cannotReachServer')
    case 'timeout':
      return t('common.errors.timedOut')
    default:
      return t('common.errors.requestFailed')
  }
}

const retryHint = computed(() => {
  const seconds = feedback.value.retryAfterSeconds
  if (seconds === null || seconds <= 0) return null
  return t('common.errors.retryIn', { count: seconds }, seconds)
})
</script>

<template>
  <Alert
    v-if="visible"
    variant="default"
    :data-feedback-kind="feedback.kind"
    :role="role"
    :aria-live="role === 'status' ? 'polite' : undefined"
    :style="palette"
    class="rounded-none"
  >
    <AlertTitle>{{ heading }}</AlertTitle>
    <AlertDescription class="text-inherit">
      <p>{{ message }}</p>
      <p v-if="retryHint" class="mt-1 text-xs">{{ retryHint }}</p>
      <p v-if="feedback.reference" class="mt-1 text-xs opacity-80">
        {{ t('errors.supportReference', { reference: feedback.reference }) }}
      </p>
      <slot />
    </AlertDescription>
  </Alert>
</template>
