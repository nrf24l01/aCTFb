<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { instancesApi } from '@/features/instances/api'
import { createIdempotencyKey } from '@/shared/api/idempotency'
import { isApiError } from '@/shared/api/errors'
import { formatDateTime } from '@/shared/lib/format'
import { statusLabel } from '@/shared/lib/status'
import type { Instance, Task } from '@/shared/types/api'

const props = defineProps<{ boardUuid: string; moduleUuid: string; task: Task }>()
const emit = defineEmits<{ (event: 'changed'): void }>()
const { t } = useI18n()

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
/** When the current start intent was first sent (threshold copy only). */
let startIntentAt = 0
const now = ref(Date.now())

const transient = computed(() =>
  instance.value ? ['PROVISIONING', 'RESETTING', 'DESTROYING'].includes(instance.value.status) : false,
)
const canStart = computed(() => !instance.value && props.task.instance.canStart)

/** §3: 10s explains the wait; 30s exposes an explicit status check. */
const startContinues = computed(
  () => Boolean(instance.value) && instance.value!.status === 'PROVISIONING' &&
    startIntentAt > 0 && now.value - startIntentAt >= 10_000,
)
const showCheckStatus = computed(
  () => Boolean(instance.value) && instance.value!.status === 'PROVISIONING' &&
    startIntentAt > 0 && now.value - startIntentAt >= 30_000,
)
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
  if (!step) return t('instances.extendShort')
  if (step % 3600 === 0) return t('instances.panel.extendHours', { hours: step / 3600 })
  return t('instances.panel.extendMinutes', { minutes: Math.round(step / 60) })
})

/** Why the server refuses an extension right now. Never guessed client-side. */
const extendDisabledReason = computed(() => {
  const current = instance.value
  if (!current) return t('instances.panel.reasonNoInstance')
  if (current.status !== 'RUNNING') {
    return t('instances.panel.reasonStatus', { status: statusLabel(current.status) })
  }
  if (remaining.value !== null && remaining.value <= 0) return t('instances.panel.reasonExpired')
  if (current.canExtend) return undefined
  if (current.extensionsRemaining === 0) return t('instances.panel.reasonNoExtensions')
  return t('instances.panel.reasonUnavailable')
})

function formatRemaining(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  if (hours > 0) {
    return t('instances.panel.durationHours', {
      hours,
      minutes: String(minutes).padStart(2, '0'),
      seconds: String(secs).padStart(2, '0'),
    })
  }
  return t('instances.panel.durationMinutes', {
    minutes,
    seconds: String(secs).padStart(2, '0'),
  })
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

/** §4: the backend's authorized command wins; the nc fallback is only for an
 * explicitly plain TCP endpoint with a hostname/IP and a valid port. */
function plainTcpCommand(endpoint: { type: string; host: string; port: number }): string | null {
  if (endpoint.type.toLowerCase() !== 'tcp') return null
  const host = endpoint.host.trim()
  if (!/^[A-Za-z0-9.:-]+$/.test(host) || endpoint.port < 1 || endpoint.port > 65535) return null
  return `nc ${host} ${endpoint.port}`
}

function endpointCommand(endpoint: { type: string; host: string; port: number; command?: string | null }): string | null {
  const supplied = endpoint.command?.trim()
  if (supplied) return supplied
  return plainTcpCommand(endpoint)
}

function endpointHref(endpoint: { type: string; url?: string | null }): string | null {
  const url = endpoint.url?.trim()
  if (!url) return null
  const type = endpoint.type.toLowerCase()
  if (type !== 'http' && type !== 'https') return null
  return /^https?:\/\//i.test(url) ? url : null
}

const resetOpen = ref(false)

async function confirmReset() {
  resetOpen.value = false
  await action('RESET')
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
    } else if (isApiError(caught) && (caught.status === 401 || caught.status === 403)) {
      // Permission loss clears restricted details immediately (§3).
      instance.value = null
      stale.value = false
      stopPoll()
      error.value = caught
    } else if (silent) {
      // A transient read failure never stops the observation chain (§3): keep
      // the last known state marked stale and retry with backoff. A 429 waits
      // the server's Retry-After window instead of the normal step.
      stale.value = true
      if (isApiError(caught) && caught.status === 429 && caught.retryAfterSeconds) {
        stopPoll()
        if (alive) {
          pollTimer = setTimeout(() => {
            if (alive && !document.hidden) void load(true)
            else if (alive) schedulePoll()
          }, caught.retryAfterSeconds * 1000)
        }
      } else {
        schedulePoll()
      }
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
  startIntentAt = Date.now()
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
      <h2 id="instance-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('instances.heading') }}</h2>
      <Button variant="outline" size="sm" :disabled="loading" @click="load()">{{ t('common.refresh') }}</Button>
    </div>
    <div class="space-y-3">
      <LoadingState v-if="loading" :rows="2" />
      <template v-else>
        <!-- A failed action must not hide the instance: the retry button lives
             inside the panel and reuses the same Idempotency-Key. -->
        <ErrorAlert v-if="error" :error="error" :title="t('instances.panel.requestFailed')" />
        <EmptyState
          v-if="!instance"
          :title="t('instances.panel.noInstance')"
          :description="task.instance.cannotStartReason || undefined"
        >
          <Button v-if="canStart" :disabled="busy" @click="start">{{ busy ? t('instances.starting') : t('instances.start') }}</Button>
          <p v-else class="text-xs text-muted-foreground">{{ t('instances.panel.notAvailable') }}</p>
        </EmptyState>
        <template v-else>
          <!-- §3: thresholds change copy only; a timeout is never proof of failure. -->
          <p v-if="startContinues" data-slot="instance-start-continues" class="text-xs text-muted-foreground" role="status">
            {{ t('instances.startContinues') }}
          </p>
          <Button v-if="showCheckStatus" data-slot="instance-check-status" variant="outline" size="sm" :disabled="busy" @click="load()">
            {{ t('instances.checkStatus') }}
          </Button>
          <div class="flex flex-wrap items-center gap-2">
            <StatusBadge :status="instance.status" />
            <span class="text-xs text-muted-foreground">{{ instance.owner.type }} {{ instance.owner.name }}</span>
            <span class="text-xs text-muted-foreground">{{ t('instances.panel.created', { date: formatDateTime(instance.createdAt) }) }}</span>
          </div>
          <div class="grid gap-2 text-sm sm:grid-cols-3">
            <p>{{ t('instances.panel.expires', { date: formatDateTime(instance.expiresAt) }) }}</p>
            <p>{{ t('instances.panel.remaining', { time: remaining === null ? '—' : formatRemaining(remaining) }) }}</p>
            <p>
              {{ t('instances.panel.extensionsUsed', { count: instance.extensionCount ?? 0 }) }}
              <span v-if="instance.extensionsRemaining != null" class="text-muted-foreground">
                {{ t('instances.panel.extensionsLeft', { count: instance.extensionsRemaining }) }}
              </span>
            </p>
          </div>
          <div class="space-y-2">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('instances.endpoints') }}</p>
            <EmptyState v-if="instance.nodes.length === 0" :title="t('instances.noNodes')" :description="t('instances.noNodesBody')" />
            <div v-for="node in instance.nodes" :key="node.uuid" class="border border-border p-2">
              <p class="text-sm font-medium">{{ node.name }}</p>
              <p v-if="node.status !== 'RUNNING'" class="text-xs text-muted-foreground" role="status">
                {{ t('instances.panel.notReadyYet') }}
              </p>
              <div v-for="endpoint in node.endpoints" :key="endpoint.key" class="mt-1 space-y-1">
                <p class="text-xs text-muted-foreground">
                  {{ endpoint.label || endpoint.key }} · {{ endpoint.type }}
                </p>
                <template v-if="node.status === 'RUNNING'">
                  <div v-if="endpointHref(endpoint)" class="flex flex-wrap items-center gap-2 text-xs">
                    <a :href="endpointHref(endpoint)!" target="_blank" rel="noopener noreferrer" class="underline decoration-border underline-offset-4">{{ t('instances.openUrl') }}</a>
                    <button class="underline decoration-border underline-offset-4" @click="copy(endpointHref(endpoint)!)">{{ t('instances.copyUrl') }}</button>
                  </div>
                  <div v-else-if="endpointCommand(endpoint)" class="flex flex-wrap items-center gap-2 text-xs">
                    <code class="break-all rounded border border-border bg-muted px-1.5 py-0.5 font-mono">{{ endpointCommand(endpoint) }}</code>
                    <button class="underline decoration-border underline-offset-4" @click="copy(endpointCommand(endpoint)!)">{{ t('instances.copyCommand') }}</button>
                  </div>
                  <p v-else class="text-xs text-muted-foreground">{{ t('instances.panel.accessUnavailable') }}</p>
                </template>
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <DropdownMenu v-if="canAct">
              <DropdownMenuTrigger as-child>
                <Button variant="outline" size="sm" :disabled="busy" :aria-label="t('instances.panel.moreActions')">⋯</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem :disabled="busy || !instance.canReset" @select="resetOpen = true">{{ t('instances.reset') }}</DropdownMenuItem>
                <DropdownMenuItem :disabled="busy" @select="destroyOpen = true">{{ t('instances.destroy') }}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              v-if="instance.status === 'RUNNING' || instance.status === 'ERROR'"
              variant="outline"
              size="sm"
              :disabled="busy || !instance.canExtend"
              @click="action('EXTEND')"
            >
              {{ busy ? t('instances.panel.extending') : extensionLabel }}
            </Button>
            <Button v-if="instance.status !== 'DESTROYING'" variant="destructive" size="sm" :disabled="busy" @click="destroyOpen = true">{{ t('instances.panel.destroyAction') }}</Button>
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
      :open="resetOpen"
      :title="t('instances.reset')"
      :description="t('instances.panel.resetDescription')"
      :confirm-label="t('instances.reset')"
      :pending="busy"
      @update:open="(open: boolean) => (resetOpen = open)"
      @confirm="confirmReset"
    />
    <ConfirmDialog
      v-model:open="destroyOpen"
      :title="t('instances.panel.destroyTitle')"
      :description="t('instances.panel.destroyDescription')"
      :confirm-label="t('instances.panel.destroyTitle')"
      destructive
      :pending="busy"
      @confirm="action('DESTROY')"
    />
  </section>
</template>