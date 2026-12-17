<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Button } from '@/components/ui/button'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import { personalAdApi, cloneCommand, type PersonalAssignment, type PersonalAttempt, type PersonalToken } from '@/features/attack-defense/personal'

// Screen F: repository name, branch, last pushed SHA, last tested SHA and the
// primary Run tests action. Clone → Edit → Push → Run tests for fresh repos.
// No progress animation before the user starts work.
const props = defineProps<{ moduleUuid: string }>()

const assignment = ref<PersonalAssignment | null>(null)
const loading = ref(true)
const loadError = ref<unknown>(null)
const actionError = ref<unknown>(null)

const token = ref<PersonalToken | null>(null)
const tokenRevealed = ref(false)
const tokenBusy = ref(false)

const running = ref(false)
const runResult = ref<{ attemptNo: number; pinnedCommit: string; replay: boolean } | null>(null)
const attempts = ref<PersonalAttempt[]>([])
const copied = ref('')

async function load() {
  loading.value = true
  loadError.value = null
  try {
    try {
      assignment.value = await personalAdApi.get(props.moduleUuid)
    } catch {
      // First authorized open creates the assignment idempotently.
      assignment.value = await personalAdApi.ensure(props.moduleUuid)
    }
    attempts.value = (await personalAdApi.attempts(props.moduleUuid, 25)).items
  } catch (caught) {
    loadError.value = caught
  } finally {
    loading.value = false
  }
}

async function issueToken() {
  tokenBusy.value = true
  actionError.value = null
  try {
    token.value = await personalAdApi.issueToken(props.moduleUuid)
    tokenRevealed.value = true // shown exactly once
  } catch (caught) {
    actionError.value = caught
  } finally {
    tokenBusy.value = false
  }
}

async function revokeToken() {
  if (!token.value) return
  tokenBusy.value = true
  try {
    await personalAdApi.revokeToken(props.moduleUuid, token.value.tokenId)
    token.value = null
    tokenRevealed.value = false
  } catch (caught) {
    actionError.value = caught
  } finally {
    tokenBusy.value = false
  }
}

async function runTests(kind: 'EXPLOIT' | 'PATCH') {
  if (!assignment.value?.headSha) return
  running.value = true
  actionError.value = null
  runResult.value = null
  try {
    runResult.value = await personalAdApi.runTests(props.moduleUuid, assignment.value.headSha, undefined, kind)
    attempts.value = (await personalAdApi.attempts(props.moduleUuid, 25)).items
  } catch (caught) {
    actionError.value = caught
  } finally {
    running.value = false
  }
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = label
    setTimeout(() => {
      copied.value = ''
    }, 1500)
  } catch {
    copied.value = ''
  }
}

function copyClone() {
  if (!assignment.value) return
  void copy(cloneCommand(window.location.origin, assignment.value.repoId), 'clone')
}

const shortSha = (sha: string) => (sha ? sha.slice(0, 7) : '—')
const untestedChanges = () =>
  assignment.value?.headSha && assignment.value.lastTestedSha &&
  assignment.value.headSha !== assignment.value.lastTestedSha

onMounted(load)
</script>

<template>
  <section class="border border-border" data-testid="ad-personal">
    <div class="border-b border-border px-4 py-3">
      <h2 class="text-lg font-semibold">Personal repository</h2>
      <p class="mt-1 text-sm text-muted-foreground">
        One private Git repository for this course. Push alone runs nothing — press Run tests.
      </p>
    </div>
    <div class="space-y-4 px-4 py-4">
      <ErrorAlert v-if="loadError" :error="loadError" title="Could not load the assignment" />
      <ErrorAlert v-if="actionError" :error="actionError" title="Action failed" />
      <LoadingState v-if="loading && !assignment" />
      <template v-else-if="assignment">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span class="font-mono" data-testid="ad-repo-id">{{ assignment.repoId }}</span>
          <span class="text-muted-foreground">branch {{ assignment.branch }}</span>
          <span class="text-muted-foreground">last push <span class="font-mono">{{ shortSha(assignment.headSha) }}</span></span>
          <span class="text-muted-foreground">last tested <span class="font-mono">{{ shortSha(assignment.lastTestedSha) }}</span></span>
          <span
            v-if="untestedChanges()"
            data-testid="ad-untested"
            class="rounded bg-status-attention-surface px-2 py-0.5 text-xs text-status-attention-ink"
          >Untested changes</span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Button
            data-testid="ad-run-tests"
            :disabled="running || !assignment.headSha"
            @click="runTests('EXPLOIT')"
          >
            {{ running ? 'Dispatching…' : 'Test attack' }}
          </Button>
          <Button
            data-testid="ad-run-defense"
            variant="outline"
            :disabled="running || !assignment.headSha"
            @click="runTests('PATCH')"
          >
            Test defense
          </Button>
          <Button
            variant="outline"
            :data-testid="`ad-copy-${copied}`"
            @click="copyClone"
          >
            {{ copied === 'clone' ? 'Copied' : 'Copy clone command' }}
          </Button>
          <Button variant="outline" :disabled="tokenBusy || token !== null" @click="issueToken">
            {{ token ? 'Token active' : 'Issue token' }}
          </Button>
          <Button v-if="token" variant="destructive" :disabled="tokenBusy" @click="revokeToken">Revoke token</Button>
        </div>

        <div v-if="tokenRevealed && token?.token" class="rounded border border-status-attention-border bg-status-attention-surface p-3 text-sm">
          <p class="font-semibold">Token (shown once)</p>
          <p class="mt-1 break-all font-mono text-xs">{{ token.token }}</p>
          <p class="mt-2 text-xs text-muted-foreground">
            Use this as the Git password with username {{ token.username }}. Expires {{ new Date(token.expiresAt).toLocaleString() }}.
            Never paste tokens into URLs.
          </p>
        </div>

        <p v-if="runResult" data-testid="ad-run-started" class="text-sm">
          Testing <span class="font-mono">{{ shortSha(runResult.pinnedCommit) }}</span>
          <span v-if="runResult.replay" class="text-muted-foreground"> · replayed attempt</span>
          <span class="text-muted-foreground"> · attempt {{ runResult.attemptNo }}</span>
        </p>

        <div>
          <p class="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Run history</p>
          <p v-if="attempts.length === 0" class="text-sm text-muted-foreground">
            No runs yet. Clone, edit, push, then press Run tests.
          </p>
          <ul v-else class="space-y-1">
            <li v-for="attempt in attempts" :key="attempt.attemptId" class="flex items-center justify-between border border-border px-3 py-2 text-sm">
              <span class="font-mono">{{ shortSha(attempt.commitSha) }}</span>
              <span class="text-xs text-muted-foreground">attempt {{ attempt.attemptNo }}</span>
              <StatusBadge :status="attempt.status" />
            </li>
          </ul>
        </div>
      </template>
    </div>
  </section>
</template>

