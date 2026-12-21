<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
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

const { t } = useI18n()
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
        {{ t('admin.operator.disabledLead') }} <code class="font-mono text-xs">FEATURE_DISABLED</code>. {{ t('admin.operator.disabledBody', { feature }) }}
      </p>
      <slot />
    </AlertDescription>
  </Alert>
  <ErrorAlert
    v-else
    :error="error"
    :title="kind === 'forbidden' ? t('admin.operator.forbiddenTitle', { feature }) : title"
  >
    <p v-if="kind === 'forbidden'" class="mt-1 text-xs text-muted-foreground">
      {{ t('admin.operator.forbiddenBody') }}
    </p>
    <slot />
  </ErrorAlert>
</template>
