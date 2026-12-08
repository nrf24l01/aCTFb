<script setup lang="ts">
import { computed } from 'vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { normalizeError } from '@/shared/api/errors'

/**
 * One safe failure surface for a request, a section load or an action.
 *
 * - Cancellation renders nothing: an aborted request is not an error.
 * - The message comes from the typed normalizer, never from a raw envelope.
 * - Tone follows the failure kind, so a rate limit or a missing record is not
 *   painted as a critical outage.
 * - `context` is a short verb phrase ("save changes") used only when the server
 *   sent no safe message, so unknown envelopes still read as an operation.
 */
const props = defineProps<{
  error: unknown
  title?: string
  context?: string
}>()

const feedback = computed(() => normalizeError(props.error, props.context))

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
  if (feedback.value.requiresUserAction) return 'Session renewed — submit again'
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
      return 'Sign in again to continue'
    case 'forbidden':
      return 'Not permitted'
    case 'not_found':
      return 'Not available'
    case 'rate_limited':
      return 'Too many attempts'
    case 'network':
      return 'Cannot reach the server'
    case 'timeout':
      return 'The request timed out'
    default:
      return 'Request failed'
  }
}

const retryHint = computed(() => {
  const seconds = feedback.value.retryAfterSeconds
  if (seconds === null || seconds <= 0) return null
  return `You can try again in ${seconds} seconds.`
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
      <p>{{ feedback.message }}</p>
      <p v-if="retryHint" class="mt-1 text-xs">{{ retryHint }}</p>
      <p v-if="feedback.reference" class="mt-1 text-xs opacity-80">
        Reference: {{ feedback.reference }}
      </p>
      <slot />
    </AlertDescription>
  </Alert>
</template>
