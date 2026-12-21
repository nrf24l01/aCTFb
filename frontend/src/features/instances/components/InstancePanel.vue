<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { instancesApi } from '@/features/instances/api'
import { createIdempotencyKey } from '@/shared/api/idempotency'
import { isApiError } from '@/shared/api/errors'
import { formatDateTime } from '@/shared/lib/format'
import type { Instance, Task } from '@/shared/types/api'

const props = defineProps<{ boardUuid: string; moduleUuid: string; task: Task }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const instance = ref<Instance | null>(null)
const loading = ref(true)
const busy = ref(false)
const error = ref<unknown>(null)
const destroyOpen = ref(false)
let pollTimer: ReturnType<typeof setTimeout> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let alive = true
// One key per action intent. It is created on the first attempt and kept across a
// failed attempt (network error, 5xx, lost response) so a retry is a replay of the
// same intent and can never consume a second extension credit. It is cleared only
// after a confirmed success or when the instance identity changes.
const retryKeys = ref<Record<string, string>>({})
/** One start intent key, kept across ambiguous failures (§3). */
let startKey: string | null = null
/** The last known state when a silent poll fails stays visible, marked stale. */
const stale = ref(false)
let pollAttempt = 0
let pollStartedAt = 0
const now = ref(Date.now())

const transient = computed(() =>
  instance.value ? ['PROVISIONING', 'RESETTING', 'DESTROYING'].includes(instance.value.status) : false,
)
const canStart = computed(() => !instance.value && props.task.instance.canStart)
const canAct = computed(() => instance.value?.status === 'RUNNING')

/** Live countdown from the server expiry, clamped at zero. */
const remaining = computed(() => {
  if (!instance.value?.expiresAt) return null
  const expires = new Date(instance.value.expiresAt).getTime()
  if (Number.isNaN(expires)) return null
  return Math.max(0, Math.floor((expires - now.value) / 1000))
})

const extensionLabel = computed(() => {
  const step = instance.value?.extensionSeconds
  if (!step) return 'Extend'
  if (step % 3600 === 0) return `Extend +${step / 3600} h`
  return `Extend +${Math.round(step / 60)} min`
})

/** Why the server refuses an extension right now. Never guessed client-side. */
const extendDisabledReason = computed(() => {
  const current = instance.value
  if (!current) return 'No instance'
  if (current.status !== 'RUNNING') return `Instance is ${current.status}`
  if (remaining.value !== null && remaining.value <= 0) return 'Instance has expired'
  if (current.canExtend) return undefined
  if (current.extensionsRemaining === 0) return 'No extensions left'
  return 'Extensions are not available for this instance'
})

function formatRemaining(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
  return `${minutes}m ${String(secs).padStart(2, '0')}s`
}

/** Hidden tabs stop polling; regaining focus revalidates once. */
function onVisibility() {
  if (document.hidden) {
    stopPoll()
    return
  }
  void load(true)
}

/** Small indirection keeps the panel tests able to stub the key source. */
function createIdempotencyKeyCompat(): string {
  return createIdempotencyKey()
}

function stopPoll() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = null
  try {
    instance.value = await instancesApi.getTaskInstance(props.boardUuid, props.moduleUuid, props.task.uuid)
    stale.value = false
    pollStartedAt = 0
    pollAttempt = 0
    if (transient.value) schedulePoll()
  } catch (caught) {
    if (isApiError(caught) && (caught.status === 404 || caught.code === 'INSTANCE_NOT_FOUND')) {
      instance.value = null
      stale.value = false
      stopPoll()
    } else if (silent) {
      // A transient read failure never stops the observation chain (§3): keep
      // the last known state marked stale and retry with backoff.
      stale.value = true
      schedulePoll()
    } else {
      error.value = caught
    }
  } finally {
    loading.value = false
  }
}

function schedulePoll() {
  stopPoll()
  if (!alive) return
  if (!pollStartedAt) pollStartedAt = Date.now()
  pollAttempt += 1
  const elapsed = Date.now() - pollStartedAt
  const base = elapsed >= 30_000 ? 5000 : pollAttempt <= 1 ? 1000 : 2500
  const jitter = Math.floor(base * 0.15 * Math.random())
  pollTimer = setTimeout(() => {
    if (alive && !document.hidden) void load(true)
    else if (alive) schedulePoll()
  }, base + jitter)
}

async function start() {
  if (busy.value) return
  busy.value = true
  error.value = null
  // One key per start intent: reused after a lost response, never a second
  // intent (§3).
  if (!startKey) startKey = createIdempotencyKeyCompat()
  try {
    instance.value = await instancesApi.startTaskInstance(props.boardUuid, props.moduleUuid, props.task.uuid, startKey)
    startKey = null
    stale.value = false
    schedulePoll()
    emit('changed')
  } catch (caught) {
    if (isApiError(caught) && (caught.status === 404 || caught.code === 'INSTANCE_NOT_FOUND')) {
      startKey = null
    }
    error.value = caught
  } finally {
    busy.value = false
  }
}

async function action(next: 'RESET' | 'DESTROY' | 'EXTEND') {
  if (busy.value) return
  busy.value = true
  error.value = null
  // Reuse the key of an unfinished attempt; generate exactly one new key per
  // intent otherwise.
  const key = retryKeys.value[next] ?? createIdempotencyKey()
  retryKeys.value = { ...retryKeys.value, [next]: key }
  try {
    instance.value = await instancesApi.taskAction(props.boardUuid, props.moduleUuid, props.task.uuid, next, key)
    const { [next]: _consumed, ...remainingKeys } = retryKeys.value
    retryKeys.value = remainingKeys
    destroyOpen.value = false
    schedulePoll()
    emit('changed')
  } catch (caught) {
    // The key stays so the next click replays the same request.
    error.value = caught
  } finally {
    busy.value = false
  }
}

function copy(value: string) {
  void navigator.clipboard?.writeText(value)
}

tickTimer = setInterval(() => {
  now.value = Date.now()
}, 1000)

// A new instance (start, reset, or another task) is a different intent: never
// carry a stale key across identities.
watch(
  () => instance.value?.uuid,
  () => {
    retryKeys.value = {}
    startKey = null
  },
)

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
})

onUnmounted(() => {
  alive = false
  stopPoll()
  if (tickTimer) clearInterval(tickTimer)
  document.removeEventListener('visibilitychange', onVisibility)
})

void load()
</script>

<template>
  <section class="space-y-3" aria-labelledby="instance-heading">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="instance-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Instance</h2>
      <Button variant="outline" size="sm" :disabled="loading" @click="load()">Refresh</Button>
    </div>
    <div class="space-y-3">
      <LoadingState v-if="loading" :rows="2" />
      <template v-else>
        <!-- A failed action must not hide the instance: the retry button lives
             inside the panel and reuses the same Idempotency-Key. -->
        <ErrorAlert v-if="error" :error="error" title="Instance request failed" />
        <EmptyState
          v-if="!instance"
          title="No instance"
          :description="task.instance.cannotStartReason || undefined"
        >
          <Button v-if="canStart" :disabled="busy" @click="start">{{ busy ? 'Starting…' : 'Start instance' }}</Button>
          <p v-else class="text-xs text-muted-foreground">Starting is not available right now.</p>
        </EmptyState>
        <template v-else>
          <div class="flex flex-wrap items-center gap-2">
            <StatusBadge :status="instance.status" />
            <span class="text-xs text-muted-foreground">{{ instance.owner.type }} {{ instance.owner.name }}</span>
            <span class="text-xs text-muted-foreground">Created {{ formatDateTime(instance.createdAt) }}</span>
          </div>
          <div class="grid gap-2 text-sm sm:grid-cols-3">
            <p>Expires: {{ formatDateTime(instance.expiresAt) }}</p>
            <p>Remaining: {{ remaining === null ? '—' : formatRemaining(remaining) }}</p>
            <p>
              Extensions used: {{ instance.extensionCount ?? 0 }}
              <span v-if="instance.extensionsRemaining != null" class="text-muted-foreground">
                · {{ instance.extensionsRemaining }} left
              </span>
            </p>
          </div>
          <div class="space-y-2">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Endpoints</p>
            <EmptyState v-if="instance.nodes.length === 0" title="No nodes yet" description="The provider has not reported node state." />
            <div v-for="node in instance.nodes" :key="node.uuid" class="border border-border p-2">
              <p class="text-sm">{{ node.key }} · {{ node.name }} · {{ node.kind }} · {{ node.status }}</p>
              <div v-for="endpoint in node.endpoints" :key="endpoint.key" class="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <span class="break-all">{{ endpoint.label || endpoint.key }} · {{ endpoint.type }} · {{ endpoint.host }}:{{ endpoint.port }} · {{ endpoint.exposure }}</span>
                <button v-if="endpoint.url" class="underline decoration-border underline-offset-4" @click="copy(endpoint.url)">Copy URL</button>
                <span v-if="endpoint.command" class="text-muted-foreground">display only: {{ endpoint.command }}</span>
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Button v-if="canAct" variant="outline" size="sm" :disabled="busy || !instance.canReset" @click="action('RESET')">Reset</Button>
            <Button
              v-if="instance.status === 'RUNNING' || instance.status === 'ERROR'"
              variant="outline"
              size="sm"
              :disabled="busy || !instance.canExtend"
              @click="action('EXTEND')"
            >
              {{ busy ? 'Extending…' : extensionLabel }}
            </Button>
            <Button v-if="instance.status !== 'DESTROYING'" variant="destructive" size="sm" :disabled="busy" @click="destroyOpen = true">Destroy</Button>
          </div>
          <p
            v-if="(instance.status === 'RUNNING' || instance.status === 'ERROR') && extendDisabledReason"
            class="text-xs text-muted-foreground"
          >
            {{ extendDisabledReason }}
          </p>
        </template>
      </template>
    </div>
    <ConfirmDialog
      v-model:open="destroyOpen"
      title="Destroy instance"
      description="This cannot be undone."
      confirm-label="Destroy instance"
      destructive
      :pending="busy"
      @confirm="action('DESTROY')"
    />
  </section>
</template>