<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { isApiError } from '@/shared/api/errors'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import FormField from '@/components/layout/FormField.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { adApi } from '@/features/attack-defense/api'
import PersonalPanel from '@/features/attack-defense/components/PersonalPanel.vue'
import { taskTypeLabel } from '@/features/boards/format'
import { formatDateTime } from '@/shared/lib/format'
import type { ADProgress, ADRepositoriesResponse, ADRun, ADRunSummary, Board, Module } from '@/shared/types/api'

const route = useRoute()
const { t } = useI18n()
const boardUuid = computed(() => String(route.params.boardUuid))
const moduleUuid = computed(() => String(route.params.moduleUuid))

const board = ref<Board | null>(null)
const module = ref<Module | null>(null)
const repositories = ref<ADRepositoriesResponse | null>(null)
const progress = ref<ADProgress | null>(null)
const runs = ref<ADRunSummary[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const actionError = ref<unknown>(null)
const runKind = ref<'EXPLOIT' | 'PATCH'>('EXPLOIT')
const commitSha = ref('')
const submitting = ref(false)
const selectedRun = ref<ADRun | null>(null)
const logs = ref<string[]>([])
const logsTruncated = ref(false)
const logsLoading = ref(false)
let pollTimer: ReturnType<typeof setTimeout> | null = null
let alive = true
let pollCount = 0

async function load() {
  loading.value = true
  error.value = null
  try {
    const [loadedBoard, loadedModule, reposSettled, progSettled, runSettled] = await Promise.all([
      boardsApi.getBoard(boardUuid.value),
      boardsApi.getModule(boardUuid.value, moduleUuid.value),
      adApi.getRepositories(boardUuid.value, moduleUuid.value).then(
        (value) => ({ ok: true as const, value }),
        (reason) => ({ ok: false as const, reason }),
      ),
      adApi.getProgress(boardUuid.value, moduleUuid.value).then(
        (value) => ({ ok: true as const, value }),
        (reason) => ({ ok: false as const, reason }),
      ),
      adApi.listRuns(boardUuid.value, moduleUuid.value, 100, 0).then(
        (value) => ({ ok: true as const, value }),
        (reason) => ({ ok: false as const, reason }),
      ),
    ])
    board.value = loadedBoard
    module.value = loadedModule
    // Personal-mode modules have no legacy external assignments: the
    // repositories/progress/runs lanes answer "not configured". That is the
    // module working as designed, not a page failure — the personal panel
    // below carries the real flow, so keep rendering it.
    const notConfigured = (settled: { ok: boolean; reason?: unknown }) =>
      !settled.ok && isApiError(settled.reason) &&
      (settled.reason.code === 'REPOSITORY_NOT_CONFIGURED' ||
        settled.reason.status === 404 ||
        settled.reason.status === 422)
    if (reposSettled.ok) repositories.value = reposSettled.value
    if (progSettled.ok) progress.value = progSettled.value
    if (runSettled.ok) {
      runs.value = runSettled.value.items
      const active = runs.value.find((run) => run.status === 'QUEUED' || run.status === 'RUNNING')
      if (active) schedulePoll()
    }
    if (!reposSettled.ok && !progSettled.ok && !runSettled.ok && !notConfigured(reposSettled) && !notConfigured(progSettled) && !notConfigured(runSettled)) {
      error.value = reposSettled.reason ?? progSettled.reason ?? runSettled.reason
    }
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer)
  if (!alive || pollCount >= 20) return
  pollCount += 1
  pollTimer = setTimeout(async () => {
    if (!alive) return
    try {
      const page = await adApi.listRuns(boardUuid.value, moduleUuid.value, 100, 0)
      runs.value = page.items
      if (selectedRun.value) {
        selectedRun.value = await adApi.getRun(boardUuid.value, moduleUuid.value, selectedRun.value.uuid)
      }
      if (runs.value.some((run) => run.status === 'QUEUED' || run.status === 'RUNNING')) schedulePoll()
    } catch {
      /* bounded polling; errors remain visible via explicit actions */
    }
  }, 5000)
}

async function createRun() {
  submitting.value = true
  actionError.value = null
  try {
    await adApi.createRun(boardUuid.value, moduleUuid.value, {
      kind: runKind.value,
      ...(commitSha.value.trim() ? { commitSha: commitSha.value.trim() } : {}),
    })
    commitSha.value = ''
    pollCount = 0
    await load()
  } catch (caught) {
    actionError.value = caught
  } finally {
    submitting.value = false
  }
}

async function openRun(run: ADRunSummary) {
  logs.value = []
  logsTruncated.value = false
  try {
    selectedRun.value = await adApi.getRun(boardUuid.value, moduleUuid.value, run.uuid)
  } catch (caught) {
    actionError.value = caught
  }
}

async function loadLogs() {
  if (!selectedRun.value) return
  logsLoading.value = true
  actionError.value = null
  try {
    const response = await adApi.getRunLogs(boardUuid.value, moduleUuid.value, selectedRun.value.uuid)
    logs.value = response.lines
    logsTruncated.value = response.truncated ?? false
  } catch (caught) {
    actionError.value = caught
  } finally {
    logsLoading.value = false
  }
}

onUnmounted(() => {
  alive = false
  if (pollTimer) clearTimeout(pollTimer)
})

void load()
</script>

<template>
  <PageContainer>
    <div class="mb-4 text-sm">
      <RouterLink
        :to="`/boards/${boardUuid}`"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ board?.name ?? t('boards.board') }}
      </RouterLink>
    </div>
    <PageHeader :title="module?.name ?? t('specialized.attackDefense')" />
    <LoadingState v-if="loading" :rows="6" />
    <ErrorAlert v-else-if="error" :error="error" :title="t('specialized.adPage.loadFailed')" />
    <div v-else class="space-y-6">
      <ErrorAlert v-if="actionError" :error="actionError" :title="t('specialized.adPage.actionFailed')" />
      <PersonalPanel :module-uuid="moduleUuid" />

      <section v-if="repositories" class="grid gap-4 border border-border p-4 md:grid-cols-2">
        <div>
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('specialized.adPage.sourceRepository') }}</p>
          <a :href="repositories.source.webUrl" target="_blank" rel="noopener noreferrer" class="break-all text-sm underline decoration-border underline-offset-4">{{ repositories.source.repositoryUrl }}</a>
          <p class="text-xs text-muted-foreground">{{ t('specialized.adPage.branchLine', { branch: repositories.source.branch, sha: repositories.source.lastCommit?.sha ?? t('specialized.adPage.noCommit') }) }}</p>
        </div>
        <div>
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('specialized.adPage.exploitRepository') }}</p>
          <a :href="repositories.exploit.webUrl" target="_blank" rel="noopener noreferrer" class="break-all text-sm underline decoration-border underline-offset-4">{{ repositories.exploit.repositoryUrl }}</a>
          <p class="text-xs text-muted-foreground">{{ t('specialized.adPage.branchLine', { branch: repositories.exploit.branch, sha: repositories.exploit.lastCommit?.sha ?? t('specialized.adPage.noCommit') }) }}</p>
        </div>
      </section>

      <section v-if="progress" class="border border-border p-4">
        <div class="grid gap-3 text-sm sm:grid-cols-4">
          <div><p class="text-xs text-muted-foreground">{{ t('specialized.adPage.totalVulnerabilities') }}</p><p class="text-lg font-semibold">{{ progress.totalVulnerabilities }}</p></div>
          <div><p class="text-xs text-muted-foreground">{{ t('specialized.adPage.found') }}</p><p class="text-lg font-semibold">{{ progress.foundCount }}</p></div>
          <div><p class="text-xs text-muted-foreground">{{ t('specialized.adPage.patched') }}</p><p class="text-lg font-semibold">{{ progress.patchedCount }}</p></div>
          <div><p class="text-xs text-muted-foreground">{{ t('specialized.adPage.score') }}</p><p class="text-lg font-semibold">{{ progress.score }}</p></div>
        </div>
        <div class="mt-3 space-y-1">
          <EmptyState v-if="progress.vulnerabilities.length === 0" :title="t('specialized.adPage.emptyVulnerabilities')" :description="t('specialized.adPage.emptyVulnerabilitiesBody')" />
          <div v-for="vulnerability in progress.vulnerabilities" :key="vulnerability.uuid" class="flex flex-wrap items-center gap-2 border-b border-border py-1 text-sm last:border-0">
            <StatusBadge :status="vulnerability.status" />
            <span>{{ vulnerability.title }}</span>
            <span v-if="vulnerability.currentPatchValid !== null && vulnerability.currentPatchValid !== undefined" class="text-sm text-muted-foreground">{{ vulnerability.currentPatchValid ? t('specialized.adPage.patchPassed') : t('specialized.adPage.patchNeedsAttention') }}</span>
          </div>
        </div>
      </section>

      <section class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-lg font-semibold">{{ t('specialized.adPage.checks') }}</h2>
        </div>
        <div class="space-y-3 px-4 py-4">
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="createRun">
            <div class="min-w-40">
              <FormField :label="t('specialized.adPage.checkLabel')" for-id="ad-run-kind">
                <Select v-model="runKind">
                  <SelectTrigger id="ad-run-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EXPLOIT">{{ t('specialized.exploit') }}</SelectItem>
                    <SelectItem value="PATCH">{{ t('specialized.patch') }}</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            </div>
            <div class="min-w-64 flex-1">
              <FormField :label="t('specialized.adPage.commitShaLabel')" for-id="ad-commit" :hint="t('specialized.adPage.commitShaHint')">
                <Input id="ad-commit" v-model="commitSha" autocomplete="off" spellcheck="false" />
              </FormField>
            </div>
            <Button type="submit" :disabled="submitting">{{ submitting ? t('specialized.adPage.queuing') : t('specialized.adPage.runCheck') }}</Button>
          </form>

          <EmptyState v-if="runs.length === 0" :title="t('specialized.adPage.noRuns')" :description="t('specialized.adPage.noRunsBody')" />
          <div v-else class="space-y-1">
            <button
              v-for="run in runs"
              :key="run.uuid"
              class="flex w-full flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-left text-sm last:border-0"
              @click="openRun(run)"
            >
              <span>
                <StatusBadge :status="run.status" />
                <span class="ml-2">{{ taskTypeLabel(run.kind) }}</span>
              </span>
              <span class="text-xs text-muted-foreground">{{ run.commitSha.slice(0, 12) }} · {{ formatDateTime(run.createdAt) }}</span>
            </button>
          </div>

          <div v-if="selectedRun" class="space-y-2 border border-border p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="flex flex-wrap items-center gap-2 text-sm font-semibold">{{ taskTypeLabel(selectedRun.kind) }} <StatusBadge :status="selectedRun.status" /></p>
              <Button variant="outline" size="sm" :disabled="logsLoading" @click="loadLogs">{{ logsLoading ? t('common.loading') : t('specialized.adPage.loadLogs') }}</Button>
            </div>
            <details v-if="selectedRun.summary">
              <summary class="cursor-pointer text-sm text-muted-foreground">{{ t('specialized.adPage.checkerSummary') }}</summary>
              <pre class="mt-2 max-h-72 overflow-auto bg-muted p-3 text-xs">{{ JSON.stringify(selectedRun.summary, null, 2) }}</pre>
            </details>
            <pre v-if="logs.length > 0" class="max-h-72 overflow-auto border border-border bg-base p-3 text-xs">{{ logs.join('\n') }}</pre>
            <p v-if="logsTruncated" class="text-xs text-gold">{{ t('specialized.adPage.logsTruncated') }}</p>
          </div>
        </div>
      </section>
    </div>
  </PageContainer>
</template>
