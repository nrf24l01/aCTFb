<script setup lang="ts">
import { computed } from 'vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import { operatorFailureKind } from './operatorErrors'

/**
 * One honest failure presentation for platform-admin reads.
 *
 * Only an explicit `FEATURE_DISABLED` answer renders as a capability notice.
 * Forbidden, network and other failures keep the real API message and trace
 * reference, with the page's retry action in the default slot.
 */
const props = defineProps<{
  error: unknown
  /** Capability name used in the disabled/forbidden wording. */
  feature: string
  /** Heading for real failures (forbidden/network/other). */
  title: string
  /** Heading used only when the backend answered FEATURE_DISABLED. */
  disabledTitle: string
}>()

const kind = computed(() => operatorFailureKind(props.error))
</script>

<template>
  <Alert
    v-if="kind === 'disabled'"
    class="rounded-none border-status-neutral-border bg-status-neutral-surface"
  >
    <AlertTitle>{{ disabledTitle }}</AlertTitle>
    <AlertDescription>
      <p>
        The backend answered <code class="font-mono text-xs">FEATURE_DISABLED</code>. This deployment does not
        expose {{ feature }}, so this is not an empty result — an operator can enable the capability in the
        deployment configuration.
      </p>
      <slot />
    </AlertDescription>
  </Alert>
  <ErrorAlert
    v-else
    :error="error"
    :title="kind === 'forbidden' ? `Not permitted to manage ${feature}` : title"
  >
    <p v-if="kind === 'forbidden'" class="mt-1 text-xs text-muted-foreground">
      The session is valid, but the backend denied this admin read. The page does not hide data client-side as a
      substitute for the server check.
    </p>
    <slot />
  </ErrorAlert>
</template>
