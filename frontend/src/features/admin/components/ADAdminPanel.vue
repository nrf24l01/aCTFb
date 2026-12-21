<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import StatusBadge from '@/components/layout/StatusBadge.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { adApi } from '@/features/attack-defense/api'
import { integrationsApi } from '@/features/integrations/api'
import { isUuid } from '@/shared/lib/validate'
import type {
  ADConfig,
  ADRepositoryAssignment,
  ADRunSummary,
  ADVulnerabilityAdmin,
  IntegrationSummary,
  SubjectType,
} from '@/shared/types/api'

const props = defineProps<{ boardUuid: string; moduleUuid: string }>()

const { t } = useI18n()

const config = ref<ADConfig | null>(null)
const configForm = reactive({
  defaultSourceBranch: 'main',
  defaultExploitBranch: 'main',
  runnerImage: '',
  runTimeoutSeconds: 300,
  maxConcurrentRunsPerSubject: 1,
  manualRerunEnabled: false,
})
const vulnerabilities = ref<ADVulnerabilityAdmin[]>([])
const repositories = ref<ADRepositoryAssignment[]>([])
const runs = ref<ADRunSummary[]>([])
const integrations = ref<IntegrationSummary[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const busy = ref(false)

const vulnOpen = ref(false)
const vulnEdit = ref<ADVulnerabilityAdmin | null>(null)
const vulnForm = reactive({
  key: '', title: '', description: '', exploitPoints: 100, patchPoints: 50,
  exploitTestSelector: '', patchTestSelector: '',
})
const vulnDelete = ref<ADVulnerabilityAdmin | null>(null)

const repoOpen = ref(false)
const repoForm = reactive({
  subjectType: 'USER' as SubjectType,
  subjectUuid: '',
  sourceIntegrationUuid: '',
  sourceRepository: '',
  sourceBranch: 'main',
  exploitIntegrationUuid: '',
  exploitRepository: '',
  exploitBranch: 'main',
})
const repoDelete = ref<ADRepositoryAssignment | null>(null)

const runAction = ref<ADRunSummary | null>(null)
const runActionKind = ref<'CANCEL' | 'RETRY'>('CANCEL')

const gitIntegrations = computed(() =>
  integrations.value.filter((integration) => ['GITHUB', 'GITLAB', 'GITEA'].includes(integration.type)),
)

async function load() {
  loading.value = true
  error.value = null
  try {
    integrations.value = (await integrationsApi.list(100, 0)).items
    try {
      config.value = await adApi.adminGetConfig(props.boardUuid, props.moduleUuid)
      Object.assign(configForm, config.value)
    } catch {
      config.value = null
    }
    vulnerabilities.value = (await adApi.adminListVulnerabilities(props.boardUuid, props.moduleUuid, 100, 0)).items
    repositories.value = (await adApi.adminListRepositories(props.boardUuid, props.moduleUuid, 100, 0)).items
    runs.value = (await adApi.adminListRuns(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

async function saveConfig() {
  busy.value = true
  error.value = null
  try {
    config.value = await adApi.adminPutConfig(props.boardUuid, props.moduleUuid, {
      defaultSourceBranch: configForm.defaultSourceBranch,
      defaultExploitBranch: configForm.defaultExploitBranch,
      runnerImage: configForm.runnerImage,
      runTimeoutSeconds: configForm.runTimeoutSeconds,
      maxConcurrentRunsPerSubject: configForm.maxConcurrentRunsPerSubject,
      manualRerunEnabled: configForm.manualRerunEnabled,
    })
    Object.assign(configForm, config.value)
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

function openVuln(vulnerability?: ADVulnerabilityAdmin) {
  vulnEdit.value = vulnerability ?? null
  Object.assign(vulnForm, vulnerability ?? {
    key: '', title: '', description: '', exploitPoints: 100, patchPoints: 50,
    exploitTestSelector: '', patchTestSelector: '',
  })
  vulnOpen.value = true
}

async function saveVuln() {
  busy.value = true
  error.value = null
  try {
    if (vulnEdit.value) {
      await adApi.adminUpdateVulnerability(props.boardUuid, props.moduleUuid, vulnEdit.value.uuid, {
        key: vulnForm.key, title: vulnForm.title, description: vulnForm.description,
        exploitPoints: vulnForm.exploitPoints, patchPoints: vulnForm.patchPoints,
        exploitTestSelector: vulnForm.exploitTestSelector, patchTestSelector: vulnForm.patchTestSelector,
      })
    } else {
      await adApi.adminCreateVulnerability(props.boardUuid, props.moduleUuid, {
        key: vulnForm.key, title: vulnForm.title, description: vulnForm.description,
        exploitPoints: vulnForm.exploitPoints, patchPoints: vulnForm.patchPoints,
        exploitTestSelector: vulnForm.exploitTestSelector, patchTestSelector: vulnForm.patchTestSelector,
      })
    }
    vulnOpen.value = false
    vulnerabilities.value = (await adApi.adminListVulnerabilities(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

async function deleteVuln() {
  if (!vulnDelete.value) return
  busy.value = true
  try {
    await adApi.adminDeleteVulnerability(props.boardUuid, props.moduleUuid, vulnDelete.value.uuid)
    vulnDelete.value = null
    vulnerabilities.value = (await adApi.adminListVulnerabilities(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

async function saveRepo() {
  busy.value = true
  error.value = null
  try {
    if (!isUuid(repoForm.subjectUuid)) throw new Error(t('admin.ad.subjectUuidInvalid'))
    if (!repoForm.sourceIntegrationUuid || !repoForm.exploitIntegrationUuid) throw new Error(t('admin.ad.chooseIntegrations'))
    await adApi.adminCreateRepository(props.boardUuid, props.moduleUuid, {
      subjectType: repoForm.subjectType,
      subjectUuid: repoForm.subjectUuid,
      sourceRepository: {
        integrationUuid: repoForm.sourceIntegrationUuid,
        repository: repoForm.sourceRepository,
        branch: repoForm.sourceBranch,
      },
      exploitRepository: {
        integrationUuid: repoForm.exploitIntegrationUuid,
        repository: repoForm.exploitRepository,
        branch: repoForm.exploitBranch,
      },
    })
    repoOpen.value = false
    repositories.value = (await adApi.adminListRepositories(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

async function deleteRepo() {
  if (!repoDelete.value) return
  busy.value = true
  try {
    await adApi.adminDeleteRepository(props.boardUuid, props.moduleUuid, repoDelete.value.uuid)
    repoDelete.value = null
    repositories.value = (await adApi.adminListRepositories(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

async function doRunAction() {
  if (!runAction.value) return
  busy.value = true
  try {
    await adApi.adminRunAction(props.boardUuid, props.moduleUuid, runAction.value.uuid, runActionKind.value)
    runAction.value = null
    runs.value = (await adApi.adminListRuns(props.boardUuid, props.moduleUuid, 100, 0)).items
  } catch (caught) {
    error.value = caught
  } finally {
    busy.value = false
  }
}

void load()
</script>

<template>
  <div class="space-y-4 border-t border-border p-4">
    <ErrorAlert v-if="error" :error="error" :title="t('admin.ad.failed')" />
    <LoadingState v-if="loading" :rows="3" />
    <template v-else>
      <section class="space-y-3 border border-border p-3">
        <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.config') }}</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <FormField :label="t('admin.ad.defaultSourceBranch')" for-id="ad-source-branch"><Input id="ad-source-branch" v-model="configForm.defaultSourceBranch" /></FormField>
          <FormField :label="t('admin.ad.defaultExploitBranch')" for-id="ad-exploit-branch"><Input id="ad-exploit-branch" v-model="configForm.defaultExploitBranch" /></FormField>
          <FormField :label="t('admin.ad.runnerImage')" for-id="ad-runner-image" :hint="t('admin.ad.runnerImageHint')"><Input id="ad-runner-image" v-model="configForm.runnerImage" /></FormField>
          <FormField :label="t('admin.ad.runTimeout')" for-id="ad-timeout"><Input id="ad-timeout" v-model.number="configForm.runTimeoutSeconds" type="number" min="1" max="3600" /></FormField>
          <FormField :label="t('admin.ad.maxConcurrent')" for-id="ad-concurrent"><Input id="ad-concurrent" v-model.number="configForm.maxConcurrentRunsPerSubject" type="number" min="1" max="10" /></FormField>
        </div>
        <label class="flex min-h-11 items-center gap-2 text-sm"><input v-model="configForm.manualRerunEnabled" type="checkbox" class="size-4 accent-[var(--text)]" /> {{ t('admin.ad.manualRerun') }}</label>
        <Button :disabled="busy" @click="saveConfig">{{ t('admin.ad.saveConfig') }}</Button>
      </section>

      <section class="space-y-2 border border-border p-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.vulnerabilities') }}</h3>
          <Button size="sm" @click="openVuln()">{{ t('admin.ad.createVulnerability') }}</Button>
        </div>
        <EmptyState v-if="vulnerabilities.length === 0" :title="t('admin.ad.noVulnerabilities')" :description="t('admin.ad.vulnerabilitiesBody')" />
        <div v-for="vulnerability in vulnerabilities" :key="vulnerability.uuid" class="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0">
          <span>{{ vulnerability.key }} · {{ vulnerability.title }} · E{{ vulnerability.exploitPoints }}/P{{ vulnerability.patchPoints }}</span>
          <span class="flex gap-1">
            <Button variant="outline" size="sm" @click="openVuln(vulnerability)">{{ t('admin.edit') }}</Button>
            <Button variant="destructive" size="sm" @click="vulnDelete = vulnerability">{{ t('common.delete') }}</Button>
          </span>
        </div>
      </section>

      <section class="space-y-2 border border-border p-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.repositoryAssignments') }}</h3>
          <Button size="sm" @click="repoOpen = true">{{ t('admin.ad.assignRepositories') }}</Button>
        </div>
        <EmptyState v-if="repositories.length === 0" :title="t('admin.ad.noAssignments')" :description="t('admin.ad.assignmentsBody')" />
        <div v-for="assignment in repositories" :key="assignment.uuid" class="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-xs last:border-0">
          <span>{{ assignment.subjectType }} {{ assignment.subjectUuid }} · {{ assignment.sourceRepository.repository }} → {{ assignment.exploitRepository.repository }}</span>
          <Button variant="destructive" size="sm" @click="repoDelete = assignment">{{ t('common.delete') }}</Button>
        </div>
      </section>

      <section class="space-y-2 border border-border p-3">
        <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.runs') }}</h3>
        <EmptyState v-if="runs.length === 0" :title="t('admin.ad.noRuns')" :description="t('admin.ad.runsBody')" />
        <div v-for="run in runs" :key="run.uuid" class="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0">
          <span><StatusBadge :status="run.status" /> {{ run.kind }}</span>
          <span class="flex gap-1">
            <Button variant="outline" size="sm" @click="runAction = run; runActionKind = 'CANCEL'">{{ t('admin.ad.cancelRun') }}</Button>
            <Button variant="outline" size="sm" @click="runAction = run; runActionKind = 'RETRY'">{{ t('admin.ad.retryRun') }}</Button>
          </span>
        </div>
      </section>
    </template>

    <Dialog v-model:open="vulnOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-black sm:max-w-lg">
        <DialogHeader><DialogTitle>{{ vulnEdit ? t('admin.ad.editVulnerability') : t('admin.ad.createVulnerability') }}</DialogTitle></DialogHeader>
        <form class="space-y-3" @submit.prevent="saveVuln">
          <FormField :label="t('admin.ad.key')" for-id="vuln-key"><Input id="vuln-key" v-model="vulnForm.key" /></FormField>
          <FormField :label="t('studio.title')" for-id="vuln-title"><Input id="vuln-title" v-model="vulnForm.title" /></FormField>
          <FormField :label="t('studio.description')" for-id="vuln-desc"><Textarea id="vuln-desc" v-model="vulnForm.description" rows="3" /></FormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <FormField :label="t('admin.ad.exploitPoints')" for-id="vuln-exploit"><Input id="vuln-exploit" v-model.number="vulnForm.exploitPoints" type="number" min="0" /></FormField>
            <FormField :label="t('admin.ad.patchPoints')" for-id="vuln-patch"><Input id="vuln-patch" v-model.number="vulnForm.patchPoints" type="number" min="0" /></FormField>
          </div>
          <FormField :label="t('admin.ad.exploitSelector')" for-id="vuln-exploit-sel"><Input id="vuln-exploit-sel" v-model="vulnForm.exploitTestSelector" /></FormField>
          <FormField :label="t('admin.ad.patchSelector')" for-id="vuln-patch-sel"><Input id="vuln-patch-sel" v-model="vulnForm.patchTestSelector" /></FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" @click="vulnOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="busy">{{ t('common.save') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="repoOpen">
      <DialogContent class="max-h-[90dvh] overflow-y-auto rounded-none border-border bg-black sm:max-w-xl">
        <DialogHeader><DialogTitle>{{ t('admin.ad.assignRepositories') }}</DialogTitle><DialogDescription>{{ t('admin.ad.assignRepositoriesBody') }}</DialogDescription></DialogHeader>
        <form class="space-y-3" @submit.prevent="saveRepo">
          <div class="grid gap-3 sm:grid-cols-2">
            <FormField :label="t('admin.ad.subjectType')" for-id="repo-subject-type">
              <Select v-model="repoForm.subjectType">
                <SelectTrigger id="repo-subject-type"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="USER">USER</SelectItem><SelectItem value="TEAM">TEAM</SelectItem></SelectContent>
              </Select>
            </FormField>
            <FormField :label="t('admin.ad.subjectUuid')" for-id="repo-subject-uuid"><Input id="repo-subject-uuid" v-model="repoForm.subjectUuid" /></FormField>
          </div>
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.sourceRepository') }}</p>
          <div class="grid gap-3 sm:grid-cols-3">
            <FormField :label="t('admin.ad.integration')" for-id="repo-source-integration">
              <Select v-model="repoForm.sourceIntegrationUuid">
                <SelectTrigger id="repo-source-integration"><SelectValue :placeholder="t('admin.ad.gitIntegration')" /></SelectTrigger>
                <SelectContent><SelectItem v-for="item in gitIntegrations" :key="item.uuid" :value="item.uuid">{{ item.name }}</SelectItem></SelectContent>
              </Select>
            </FormField>
            <FormField :label="t('admin.ad.repository')" for-id="repo-source-path"><Input id="repo-source-path" v-model="repoForm.sourceRepository" placeholder="group/project" /></FormField>
            <FormField :label="t('admin.ad.branch')" for-id="repo-source-branch"><Input id="repo-source-branch" v-model="repoForm.sourceBranch" /></FormField>
          </div>
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('admin.ad.exploitRepository') }}</p>
          <div class="grid gap-3 sm:grid-cols-3">
            <FormField :label="t('admin.ad.integration')" for-id="repo-exploit-integration">
              <Select v-model="repoForm.exploitIntegrationUuid">
                <SelectTrigger id="repo-exploit-integration"><SelectValue :placeholder="t('admin.ad.gitIntegration')" /></SelectTrigger>
                <SelectContent><SelectItem v-for="item in gitIntegrations" :key="item.uuid" :value="item.uuid">{{ item.name }}</SelectItem></SelectContent>
              </Select>
            </FormField>
            <FormField :label="t('admin.ad.repository')" for-id="repo-exploit-path"><Input id="repo-exploit-path" v-model="repoForm.exploitRepository" placeholder="group/project" /></FormField>
            <FormField :label="t('admin.ad.branch')" for-id="repo-exploit-branch"><Input id="repo-exploit-branch" v-model="repoForm.exploitBranch" /></FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" @click="repoOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="busy">{{ t('admin.ad.assign') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmDialog :open="Boolean(vulnDelete)" :title="t('admin.ad.deleteVulnerability')" :description="t('admin.ad.deleteVulnerabilityBody')" :confirm-label="t('common.delete')" destructive :pending="busy" @update:open="(open) => { if (!open) vulnDelete = null }" @confirm="deleteVuln" />
    <ConfirmDialog :open="Boolean(repoDelete)" :title="t('admin.ad.deleteAssignment')" :description="t('admin.ad.deleteAssignmentBody')" :confirm-label="t('common.delete')" destructive :pending="busy" @update:open="(open) => { if (!open) repoDelete = null }" @confirm="deleteRepo" />
    <ConfirmDialog :open="Boolean(runAction)" :title="t('admin.ad.runActionTitle')" :description="t('admin.ad.runActionBody', { kind: runActionKind, uuid: runAction?.uuid ?? '' })" :confirm-label="runActionKind === 'CANCEL' ? t('admin.ad.cancelRun') : t('admin.ad.retryRun')" destructive :pending="busy" @update:open="(open) => { if (!open) runAction = null }" @confirm="doRunAction" />
  </div>
</template>