<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import InlineAlert from './InlineAlert.vue'

/**
 * App-level connectivity hint.
 *
 * The browser signal is only a hint, not proof that the server is reachable,
 * so the copy never claims an outage. This component performs no request and
 * no retry: the surface that owns the data decides when to revalidate. The
 * main shell mounts it later; it must not be duplicated per request.
 */
const props = withDefaults(
  defineProps<{
    /** Optional override (for a specimen or a test); defaults to `navigator.onLine`. */
    online?: boolean
  }>(),
  // Explicit `undefined` keeps an absent Boolean prop absent instead of Vue's
  // usual `false` cast, so the browser signal is the real default.
  { online: undefined },
)

const browserOnline = ref(typeof navigator === 'undefined' ? true : navigator.onLine)

const online = computed(() => props.online ?? browserOnline.value)

function update() {
  browserOnline.value = typeof navigator === 'undefined' ? true : navigator.onLine
}

onMounted(() => {
  if (typeof window === 'undefined') return
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
})

onBeforeUnmount(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('online', update)
  window.removeEventListener('offline', update)
})
</script>

<template>
  <InlineAlert
    v-if="!online"
    data-slot="connection-status"
    tone="attention"
    title="You appear to be offline"
    live="polite"
  >
    <p>
      This browser reports no connection. Pages that are already loaded stay readable, but saving,
      submitting and refreshing will fail until the connection returns.
    </p>
  </InlineAlert>
</template>
