<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ChevronLeftIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import AdminSection from '@/features/admin/platform/AdminSection.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import TemplateAllowlistPanel from '@/features/admin/platform/templates/TemplateAllowlistPanel.vue'
import TemplateVersionsPanel from '@/features/admin/platform/templates/TemplateVersionsPanel.vue'
import { buildAllowlistRequest } from '@/features/admin/platform/templates/allowlistPayload'
import { templatesApi } from '@/features/templates/api'
import { integrationsApi } from '@/features/integrations/api'
import { isApiError } from '@/shared/api/errors'
import { fileToBase64 } from '@/shared/lib/base64'
import { validateRelativePath } from '@/features/templates/validation'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'
import type {
  DeploymentTemplate,
  DeploymentTemplateAllowlist,
  DeploymentTemplateDiff,
  DeploymentTemplateDraft,
  DeploymentTemplateFile,
  DeploymentTemplatePreview,
  DeploymentTemplateValidation,
  DeploymentTemplateVersion,
  IntegrationSummary,
} from '@/shared/types/api'

const { t } = useI18n()
const route = useRoute()
const templateUuid = computed(() => String(route.params.templateUuid))

const template = ref<DeploymentTemplate | null>(null)
const draft = ref<DeploymentTemplateDraft | null>(null)
const yaml = ref('')
const lineNumbers = computed(() => Array.from({ length: yaml.value.split('\n').length }, (_, index) => index + 1).join('\n'))
const lineGutter = ref<HTMLElement | null>(null)
function syncYamlScroll(event: Event) {
  if (lineGutter.value) lineGutter.value.scrollTop = (event.target as HTMLTextAreaElement).scrollTop
}
const files = ref<DeploymentTemplateFile[]>([])
const versions = ref<DeploymentTemplateVersion[]>([])
const allowlists = ref<DeploymentTemplateAllowlist[]>([])
const integrations = ref<IntegrationSummary[]>([])
const loading = ref(true)
const error = ref<unknown>(null)
const busy = ref(false)
const validation = ref<DeploymentTemplateValidation | null>(null)
const preview = ref<DeploymentTemplatePreview | null>(null)
const actionError = ref<unknown>(null)
const fromVersion = ref('')
const toVersion = ref('')
const diff = ref<DeploymentTemplateDiff | null>(null)
const publishOpen = ref(false)
const versionNote = ref('')
const allowlistError = ref<unknown>(null)
const allowlistPending = ref(false)
const revokeTarget = ref<DeploymentTemplateAllowlist | null>(null)
const allowlistUnavailableReason = ref<'disabled' | 'integrations-disabled' | 'not-routed' | 'forbidden' | null>(null)

const allowlistForm = reactive({
  version: '',
  kind: 'CONTAINER' as 'VM' | 'CONTAINER',
  integration: '',
  board: '',
  module: '',
})

const fileInputKey = ref(0)
const savedSnapshot = ref({ yaml: '', files: '[]' })
let loadToken = 0

const dirty = computed(
  () => savedSnapshot.value.yaml !== yaml.value || savedSnapshot.value.files !== JSON.stringify(files.value),
)
const guard = useEditorPageGuard(() => dirty.value, { identityParams: ['templateUuid'] })
onBeforeUnmount(() => { loadToken += 1 })
watch([yaml, () => JSON.stringify(files.value)], () => {
  validation.value = null
  preview.value = null
})

function takeSnapshot() {
  savedSnapshot.value = { yaml: yaml.value, files: JSON.stringify(files.value) }
}

function resetTemplateState() {
  template.value = null
  draft.value = null
  yaml.value = ''
  files.value = []
  versions.value = []
  allowlists.value = []
  integrations.value = []
  validation.value = null
  preview.value = null
  actionError.value = null
  diff.value = null
  fromVersion.value = ''
  toVersion.value = ''
  allowlistError.value = null
  allowlistUnavailableReason.value = null
  allowlistForm.version = ''
  allowlistForm.integration = ''
  allowlistForm.board = ''
  allowlistForm.module = ''
  takeSnapshot()
}

async function load() {
  const token = ++loadToken
  loading.value = true
  error.value = null
  resetTemplateState()
  try {
    const [loadedTemplate, loadedDraft, versionPage] = await Promise.all([
      templatesApi.get(templateUuid.value),
      templatesApi.getDraft(templateUuid.value),
      templatesApi.listVersions(templateUuid.value, 100, 0),
    ])
    if (token !== loadToken) return
    template.value = loadedTemplate
    draft.value = loadedDraft
    yaml.value = loadedDraft.manifestYaml
    files.value = [...loadedDraft.files]
    versions.value = versionPage.items
    if (versions.value.length > 1) {
      fromVersion.value = String(versions.value[1].version)
      toVersion.value = String(versions.value[0].version)
    }
    if (versions.value.length > 0) allowlistForm.version = versions.value[0].uuid
    takeSnapshot()
    try {
      // Independent calls: a disabled integrations feature must not hide the
      // allowlist state behind a misleading "not routed" message.
      const [allowlistSettled, integrationsSettled] = await Promise.allSettled([
        templatesApi.listAllowlists(templateUuid.value),
        integrationsApi.list(100, 0),
      ])
      if (token !== loadToken) return
      let allowlistFailed: unknown = null
      if (allowlistSettled.status === 'fulfilled') {
        allowlists.value = allowlistSettled.value.items
      } else {
        allowlistFailed = allowlistSettled.reason
      }
      let integrationsFailed: unknown = null
      if (integrationsSettled.status === 'fulfilled') {
        integrations.value = integrationsSettled.value.items
      } else {
        integrationsFailed = integrationsSettled.reason
      }
      // Attribute each failure to its own reason so the panel explains the
      // actual cause instead of a guess.
      if (allowlistFailed !== null) {
        if (isApiError(allowlistFailed) && allowlistFailed.code === 'FEATURE_DISABLED') {
          allowlistUnavailableReason.value = 'disabled'
        } else if (isApiError(allowlistFailed) && allowlistFailed.status === 403) {
          allowlistUnavailableReason.value = 'forbidden'
        } else if (isApiError(allowlistFailed) && allowlistFailed.status === 404) {
          // The allowlist routes are only registered with runtime instances
          // enabled. A 404 here is reported as "not routed", never as an
          // empty allowlist and never as a disabled template catalog.
          allowlistUnavailableReason.value = 'not-routed'
        } else {
          throw allowlistFailed
        }
      } else if (integrationsFailed !== null) {
        // Allowlists loaded, but target pickers need integration credentials.
        if (
          isApiError(integrationsFailed) &&
          (integrationsFailed.code === 'FEATURE_DISABLED' || integrationsFailed.status === 404)
        ) {
          allowlistUnavailableReason.value = 'integrations-disabled'
        } else {
          throw integrationsFailed
        }
      }
    } catch (caught) {
      // Anything not mapped to an availability reason is a real failure;
      // surface it through the page error state.
      throw caught
    }
  } catch (caught) {
    if (token === loadToken) error.value = caught
  } finally {
    if (token === loadToken) loading.value = false
  }
}

async function saveDraft(): Promise<boolean> {
  if (busy.value) return false
  actionError.value = null
  const bad = files.value.map((file) => validateRelativePath(file.path)).find(Boolean)
  if (bad) {
    actionError.value = new Error(bad)
    return false
  }
  busy.value = true
  const token = loadToken
  const uuid = templateUuid.value
  const submitted = { yaml: yaml.value, files: JSON.stringify(files.value) }
  try {
    const saved = await templatesApi.putDraft(uuid, {
      manifestYaml: submitted.yaml,
      files: JSON.parse(submitted.files) as DeploymentTemplateFile[],
    })
    if (token !== loadToken || uuid !== templateUuid.value) return false
    const unchanged = yaml.value === submitted.yaml && JSON.stringify(files.value) === submitted.files
    draft.value = saved
    savedSnapshot.value = { yaml: saved.manifestYaml, files: JSON.stringify(saved.files) }
    if (!unchanged) {
      actionError.value = new Error(t('admin.templateEditor.saveLatest'))
      return false
    }
    files.value = [...saved.files]
    yaml.value = saved.manifestYaml
    return true
  } catch (caught) {
    if (token === loadToken) actionError.value = caught
    return false
  } finally {
    if (token === loadToken) busy.value = false
  }
}

async function validate() {
  if (!(await saveDraft())) return
  const token = loadToken
  const revision = savedSnapshot.value
  busy.value = true
  try {
    const result = await templatesApi.validate(templateUuid.value)
    if (token === loadToken && !dirty.value && savedSnapshot.value === revision) validation.value = result
  } catch (caught) {
    if (token === loadToken) actionError.value = caught
  } finally {
    if (token === loadToken) busy.value = false
  }
}

async function runPreview() {
  if (!(await saveDraft())) return
  const token = loadToken
  const revision = savedSnapshot.value
  busy.value = true
  try {
    const result = await templatesApi.preview(templateUuid.value)
    if (token === loadToken && !dirty.value && savedSnapshot.value === revision) preview.value = result
  } catch (caught) {
    if (token === loadToken) actionError.value = caught
  } finally {
    if (token === loadToken) busy.value = false
  }
}

async function publish() {
  if (!(await saveDraft())) return
  const token = loadToken
  const uuid = templateUuid.value
  busy.value = true
  try {
    await templatesApi.publish(uuid, versionNote.value.trim())
    if (token !== loadToken) return
    publishOpen.value = false
    versionNote.value = ''
    // Publishing updates immutable versions, not the author's newer local draft.
    const page = await templatesApi.listVersions(uuid, 100, 0)
    if (token === loadToken) versions.value = page.items
  } catch (caught) {
    if (token === loadToken) actionError.value = caught
  } finally {
    if (token === loadToken) busy.value = false
  }
}

async function addFiles(event: Event) {
  const target = event.target as HTMLInputElement
  const selected = Array.from(target.files ?? [])
  target.value = ''
  fileInputKey.value += 1
  if (selected.length === 0) return
  actionError.value = null
  if (files.value.length + selected.length > 256) {
    actionError.value = new Error(t('admin.templateEditor.tooManyFiles'))
    return
  }
  for (const file of selected) {
    const path = file.webkitRelativePath || file.name
    const problem = validateRelativePath(path)
    if (problem) {
      actionError.value = new Error(problem)
      return
    }
    files.value.push({ path, contentBase64: await fileToBase64(file) })
  }
}

function removeFile(index: number) {
  files.value.splice(index, 1)
}

async function loadDiff() {
  const from = Number(fromVersion.value)
  const to = Number(toVersion.value)
  if (!Number.isInteger(from) || !Number.isInteger(to)) return
  busy.value = true
  try {
    diff.value = await templatesApi.diff(templateUuid.value, to, from)
  } catch (caught) {
    actionError.value = caught
  } finally {
    busy.value = false
  }
}

async function createAllowlist() {
  allowlistError.value = null
  allowlistPending.value = true
  try {
    const payload = buildAllowlistRequest(allowlistForm, versions.value)
    if (!payload.ok) throw new Error(payload.message)
    await templatesApi.createAllowlist(templateUuid.value, payload.body)
    allowlists.value = (await templatesApi.listAllowlists(templateUuid.value)).items
  } catch (caught) {
    allowlistError.value = caught
  } finally {
    allowlistPending.value = false
  }
}

async function revokeAllowlist() {
  const entry = revokeTarget.value
  if (!entry) return
  allowlistError.value = null
  try {
    await templatesApi.revokeAllowlist(templateUuid.value, entry.uuid)
    revokeTarget.value = null
    allowlists.value = (await templatesApi.listAllowlists(templateUuid.value)).items
  } catch (caught) {
    allowlistError.value = caught
  }
}

const integrationOptions = computed(() =>
  integrations.value.filter((item) => {
    if (item.kind) return item.kind === allowlistForm.kind
    return allowlistForm.kind === 'VM' ? item.type === 'PROXMOX' : item.type === 'CONTAINER'
  }),
)

watch(templateUuid, () => { void load() }, { immediate: true })
</script>

<template>
  <PageContainer>
    <ConfirmDialog
      :open="guard.discardOpen.value"
      :title="t('admin.templateEditor.discardTitle')"
      :description="t('admin.templateEditor.discardBody')"
      :confirm-label="t('studio.pages.discardConfirm')"
      destructive
      @update:open="(open) => { if (!open) guard.keepEditing() }"
      @confirm="guard.discardAndLeave"
    />
    <div class="mb-4 text-sm">
      <RouterLink
        to="/admin/templates"
        class="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4"
      >
        <ChevronLeftIcon aria-hidden="true" class="size-3.5 shrink-0" />
        {{ t('navigation.templates') }}
      </RouterLink>
    </div>

    <PageHeader :title="template?.name ?? t('admin.templateEditor.templateFallback')">
      <template #description>
        <span class="font-mono">{{ template?.slug ?? templateUuid }}</span>
        <span v-if="dirty" class="ml-2 text-status-attention-ink">{{ t('admin.templateEditor.unsaved') }}</span>
      </template>
      <template #actions>
        <Button variant="outline" :disabled="busy || loading || Boolean(error)" @click="saveDraft">{{ t('studio.saveDraft') }}</Button>
        <Button variant="outline" :disabled="busy || loading || Boolean(error)" @click="validate">{{ t('admin.templateEditor.validate') }}</Button>
        <Button variant="outline" :disabled="busy || loading || Boolean(error)" @click="runPreview">{{ t('admin.templateEditor.previewPlan') }}</Button>
        <Button :disabled="busy || loading || Boolean(error)" @click="publishOpen = true">{{ t('admin.templateEditor.publish') }}</Button>
      </template>
    </PageHeader>

    <LoadingState v-if="loading" :rows="6" />
    <OperatorLoadFailure
      v-else-if="error"
      :error="error"
      :feature="t('admin.templateEditor.feature')"
      :title="t('admin.templateEditor.loadFailed')"
      :disabled-title="t('admin.templateEditor.disabledTitle')"
    >
      <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
    </OperatorLoadFailure>

    <div v-else class="space-y-6">
      <ErrorAlert v-if="actionError" :error="actionError" :title="t('admin.templateEditor.actionFailed')" />

      <AdminSection
        :title="t('admin.templateEditor.manifest')"
        :description="t('admin.templateEditor.manifestBody')"
      >
        <div class="relative min-w-0 border border-input pl-12">
          <pre
            ref="lineGutter"
            data-slot="yaml-line-numbers"
            aria-hidden="true"
            class="pointer-events-none absolute inset-y-0 left-0 m-0 w-12 select-none overflow-hidden border-r border-border px-2 py-2 text-right font-mono text-sm leading-5 text-muted-foreground"
          >{{ lineNumbers }}</pre>
          <Textarea
            v-model="yaml"
            rows="18"
            wrap="off"
            class="field-sizing-fixed rounded-none border-0 font-mono text-sm leading-5"
            :aria-label="t('admin.templateEditor.manifestLabel')"
            spellcheck="false"
            @scroll="syncYamlScroll"
          />
        </div>
      </AdminSection>

      <AdminSection
        :title="t('admin.templateEditor.packageFiles')"
        :description="t('admin.templateEditor.packageFilesBody')"
      >
        <template #actions>
          <Input :key="fileInputKey" type="file" multiple class="max-w-sm" :aria-label="t('admin.templateEditor.addFiles')" @change="addFiles" />
        </template>
        <EmptyState
          v-if="files.length === 0"
          :title="t('admin.templateEditor.noFiles')"
          :description="t('admin.templateEditor.noFilesBody')"
        />
        <div v-else class="space-y-2">
          <div
            v-for="(file, index) in files"
            :key="index"
            class="flex flex-wrap items-center gap-2 border border-border px-3 py-2"
          >
            <Input v-model="file.path" class="min-w-0 flex-1" :aria-label="t('admin.templateEditor.filePathLabel')" />
            <span class="text-xs text-muted-foreground">{{ t('admin.templateEditor.base64Bytes', { count: file.contentBase64.length }) }}</span>
            <Button variant="ghost" size="sm" class="text-destructive" @click="removeFile(index)">
              {{ t('admin.groupsPage.remove') }}
            </Button>
          </div>
        </div>
      </AdminSection>

      <AdminSection
        v-if="validation"
        :title="validation.valid ? t('admin.templateEditor.diagnosticsValid') : t('admin.templateEditor.diagnosticsInvalid')"
        :description="t('admin.templateEditor.diagnosticsBody')"
      >
        <p v-if="validation.findings.length === 0" class="text-sm text-muted-foreground">{{ t('admin.pluginInstall.noFindings') }}</p>
        <ul v-else class="space-y-2">
          <li
            v-for="(finding, index) in validation.findings"
            :key="`${finding.code}-${index}`"
            class="border-l-2 pl-3"
            :class="finding.severity === 'error' ? 'border-status-error-border' : 'border-status-attention-border'"
          >
            <p class="text-xs uppercase text-muted-foreground">
              {{ finding.severity }} · <code class="font-mono">{{ finding.code }}</code> ·
              <span class="break-all font-mono">{{ finding.path }}</span>
            </p>
            <p class="text-sm">{{ finding.message }}</p>
          </li>
        </ul>
      </AdminSection>

      <AdminSection
        v-if="preview"
        :title="t('admin.templateEditor.previewTitle')"
        :description="t('admin.templateEditor.previewBody')"
      >
        <div class="grid gap-4 md:grid-cols-2">
          <div>
            <p class="mb-2 text-sm font-semibold">{{ t('admin.templateEditor.nodes') }}</p>
            <p v-if="preview.nodes.length === 0" class="text-sm text-muted-foreground">{{ t('admin.templateEditor.noNodes') }}</p>
            <ul v-else class="space-y-1 text-sm">
              <li v-for="node in preview.nodes" :key="node.key" class="break-words">
                <span class="font-mono">{{ node.key }}</span> · {{ node.name }} · {{ t('admin.instancesPage.kind', { kind: node.kind }) }} ·
                {{ node.action }}
              </li>
            </ul>
          </div>
          <div>
            <p class="mb-2 text-sm font-semibold">{{ t('admin.templateEditor.endpoints') }}</p>
            <p v-if="preview.endpoints.length === 0" class="text-sm text-muted-foreground">{{ t('admin.templateEditor.noEndpoints') }}</p>
            <ul v-else class="space-y-1 text-sm">
              <li
                v-for="endpoint in preview.endpoints"
                :key="`${endpoint.nodeKey}:${endpoint.key}`"
                class="break-words"
              >
                <span class="font-mono">{{ endpoint.nodeKey }}/{{ endpoint.key }}</span> ·
                {{ endpoint.protocol }} · {{ endpoint.exposure }}
              </li>
            </ul>
          </div>
        </div>
        <ul v-if="preview.warnings.length > 0" class="space-y-1">
          <li v-for="(warning, index) in preview.warnings" :key="index" class="text-xs text-status-attention-ink">
            {{ warning }}
          </li>
        </ul>
      </AdminSection>

      <TemplateVersionsPanel
        :versions="versions"
        :from-version="fromVersion"
        :to-version="toVersion"
        :diff="diff"
        :busy="busy"
        @update:from-version="fromVersion = $event"
        @update:to-version="toVersion = $event"
        @diff="loadDiff"
      />

      <TemplateAllowlistPanel
        :allowlists="allowlists"
        :unavailable-reason="allowlistUnavailableReason"
        :versions="versions"
        :integration-options="integrationOptions"
        :pending="allowlistPending"
        :error="allowlistError"
        :form="allowlistForm"
        @create="createAllowlist"
        @revoke="revokeTarget = $event"
      />
    </div>

    <Dialog v-model:open="publishOpen">
      <DialogContent class="rounded-none border-border bg-background">
        <DialogHeader>
          <DialogTitle>{{ t('admin.templateEditor.publishTitle') }}</DialogTitle>
          <DialogDescription>
            {{ t('admin.templateEditor.publishBody') }}
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-4" novalidate @submit.prevent="publish">
          <FormField :label="t('admin.templateEditor.versionNote')" for-id="version-note" :hint="t('admin.templateEditor.versionNoteHint')">
            <Textarea id="version-note" v-model="versionNote" rows="3" maxlength="2000" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" :disabled="busy" @click="publishOpen = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="busy || !versionNote.trim()">
              {{ busy ? t('studio.boardPage.publishing') : t('admin.templateEditor.publish') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      :open="Boolean(revokeTarget)"
      :title="t('admin.templateEditor.revokeTitle')"
      :description="t('admin.templateEditor.revokeBody', { version: revokeTarget?.templateVersionUuid ?? t('admin.templateEditor.thisVersion') })"
      :confirm-label="t('admin.templateEditor.revokeConfirm')"
      destructive
      @update:open="(open) => { if (!open) revokeTarget = null }"
      @confirm="revokeAllowlist"
    />
  </PageContainer>
</template>
