<script setup lang="ts">
import { computed } from 'vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/**
 * Compact, semantic inline feedback for a local region: a stale-data notice, a
 * completed save, a permission boundary. It is not a toast and never owns a
 * request; the caller decides when it appears. Error copy should come from
 * `ErrorAlert`, which normalizes untrusted failures.
 */
type Tone = 'info' | 'success' | 'attention' | 'error' | 'neutral'

const props = withDefaults(
  defineProps<{
    tone?: Tone
    title: string
    /** Urgent failures use `alert`; everything else is a polite status. */
    live?: 'polite' | 'alert' | 'off'
  }>(),
  { tone: 'neutral', live: 'polite' },
)

const toneVar = computed(() => (props.tone === 'neutral' ? 'neutral' : props.tone))

const palette = computed(() => ({
  borderColor: `var(--status-${toneVar.value}-border)`,
  backgroundColor: `var(--status-${toneVar.value}-surface)`,
  color: `var(--status-${toneVar.value}-ink)`,
}))

const role = computed(() => {
  if (props.live === 'alert') return 'alert'
  if (props.live === 'off') return undefined
  return 'status'
})
</script>

<template>
  <Alert
    variant="default"
    data-slot="inline-alert"
    :data-tone="tone"
    :role="role"
    :aria-live="live === 'off' ? undefined : live"
    :style="palette"
    class="rounded-none"
  >
    <AlertTitle>{{ title }}</AlertTitle>
    <AlertDescription class="text-inherit">
      <slot />
    </AlertDescription>
  </Alert>
</template>
