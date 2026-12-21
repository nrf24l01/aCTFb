<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import ImportDialog from '@/features/projects/components/ImportDialog.vue'
import { projectsApi } from '@/features/projects/api'
import { useSession } from '@/features/auth/session'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'
import { formatDateTime } from '@/shared/lib/format'
import type { Project, ProjectCommit, ProjectDraft, ProjectDraftPath, ProjectRelease } from '@/shared/types/api'

// CodeMirror is loaded only on this route (spec: dynamic editor load).
const CodeEditor = defineAsyncComponent(() => import('@/features/projects/components/CodeEditor.vue'))

const { t } = useI18n()
const route = useRoute()
const { state } = useSession()
const isStaff = computed(() => state.user?.roles.includes('admin') ?? false)

const projectId = computed(() => String(route.params.projectUuid ?? ''))

const project = ref<Project | null>(null)
const draft = ref<ProjectDraft | null>(null)
const activePath = ref<string>('')
const activeContent = ref<string>('')
const activeDirty = ref(false)
const revision = ref(0)
const headSha = ref<string>('')
const loading = ref(false)
const loadError = ref<unknown>(null)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const saveError = ref<unknown>(null)
const commitNote = ref('')
const committing = ref(false)
const importOpen = ref(false)

const tab = ref<'files' | 'history' | 'releases'>('files')
const history = ref<ProjectCommit[]>([])
const releases = ref<ProjectRelease[]>([])
const tabLoading = ref(false)

// Draft edits live only in memory until Save; leaving with unsaved edits asks
// exactly like the studio authoring pages do.
const guard = useEditorPageGuard(() => activeDirty.value, { identityParams: ['projectUuid'] })

const files = computed<ProjectDraftPath[]>(() => draft.value?.paths ?? [])
const kindLabelKeys: Record<Project['kind'], string> = {
  TASK: 'admin.library.kindTask',
  PENTEST: 'admin.library.kindPentest',
  ATTACK_DEFENSE: 'admin.library.kindAttackDefense',
  ENVIRONMENT: 'admin.library.kindEnvironment',
  COMPONENT: 'admin.library.kindComponent',
  TEST_SUITE: 'admin.library.kindTestSuite',
}
const binaryHints = /\.(png|jpe?g|gif|webp|ico|zip|tar|gz|tgz|pdf|woff2?|ttf|otf|so|dll|bin)$/i

function decodeContent(encoded?: string): string {
  if (!encoded) return ''
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)))
  } catch {
    return ''
  }
}

function encodeContent(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  bytes.forEach((b) => {
    binary += String.fromCharCode(b)
  })
  return btoa(binary)
}

function isEditable(path: string): boolean {
  return !binaryHints.test(path)
}

async function load() {
  if (!isStaff.value || !projectId.value) return
  loading.value = true
  loadError.value = null
  try {
    project.value = await projectsApi.get(projectId.value)
    const loaded = await projectsApi.draft(projectId.value)
    draft.value = loaded
    revision.value = loaded.revision
    if (loaded.paths.length > 0 && !activePath.value) {
      openFile(loaded.paths[0].path)
    }
  } catch (caught) {
    loadError.value = caught
  } finally {
    loading.value = false
  }
}

function openFile(path: string) {
  const entry = files.value.find((candidate) => candidate.path === path)
  if (!entry) return
  activePath.value = path
  activeContent.value = decodeContent(entry.content)
  activeDirty.value = false
}

function onEditorChange(text: string) {
  activeContent.value = text
  activeDirty.value = true
  saveState.value = 'idle'
}

async function saveActiveFile() {
  if (!projectId.value || !activePath.value) return
  saveState.value = 'saving'
  saveError.value = null
  try {
    const updated = await projectsApi.saveDraft(projectId.value, {
      expectedRevision: revision.value,
      paths: [
        {
          path: activePath.value,
          mode: files.value.find((f) => f.path === activePath.value)?.mode ?? '100644',
          content: encodeContent(activeContent.value),
        },
      ],
    })
    draft.value = updated
    revision.value = updated.revision
    activeDirty.value = false
    saveState.value = 'saved'
  } catch (caught) {
    saveState.value = 'error'
    saveError.value = caught
  }
}

async function commitDraft() {
  if (!projectId.value) return
  committing.value = true
  saveError.value = null
  try {
    const record = await projectsApi.commit(projectId.value, commitNote.value.trim() || t('admin.project.noNote'))
    headSha.value = record.sha
    commitNote.value = ''
    activeDirty.value = false
    saveState.value = 'saved'
    await load()
    // The commit button lives in the history tab; refresh it so the new
    // commit appears without a tab switch or reload.
    if (tab.value === 'history' || tab.value === 'releases') {
      await loadTab(tab.value)
    }
  } catch (caught) {
    saveError.value = caught
  } finally {
    committing.value = false
  }
}

async function loadTab(name: 'history' | 'releases') {
  tabLoading.value = true
  try {
    if (name === 'history') {
      const page = await projectsApi.history(projectId.value, 50)
      history.value = page.items
      if (page.items.length > 0) headSha.value = page.items[0].sha
    } else {
      const page = await projectsApi.releases(projectId.value)
      releases.value = page.items
    }
  } finally {
    tabLoading.value = false
  }
}

watch(tab, (name) => {
  if (name !== 'files') void loadTab(name)
})

// Keyboard save: Ctrl/Cmd+S commits the whole changed tree (suggested note).
function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (activeDirty.value) void saveActiveFile()
    else if (files.value.length > 0) void commitDraft()
  }
}
window.addEventListener('keydown', onKeydown)
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

function onImportApplied() {
  importOpen.value = false
  activePath.value = ''
  void load()
}

const shortSha = (sha: string) => sha.slice(0, 7)

void load()
</script>

<template>
  <PageContainer>
    <ConfirmDialog
      :open="guard.discardOpen.value"
      :title="t('admin.project.discardTitle')"
      :description="t('admin.project.discardBody')"
      :confirm-label="t('studio.pages.discardConfirm')"
      destructive
      @update:open="(open) => { if (!open) guard.keepEditing() }"
      @confirm="guard.discardAndLeave"
    />
    <LoadingState v-if="loading && !project" />
    <EmptyState
      v-else-if="!isStaff"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.project.adminOnlyBody')"
    />
    <ErrorAlert v-else-if="loadError" :error="loadError" :title="t('admin.project.loadFailed')" />
    <template v-else-if="project">
      <PageHeader :title="project.name">
        <template #actions>
          <Button data-testid="project-import" variant="outline" @click="importOpen = true">{{ t('admin.import.title') }}</Button>
          <Button
            data-testid="project-save"
            :disabled="!activePath || !activeDirty || saveState === 'saving'"
            @click="saveActiveFile"
          >
            {{ saveState === 'saving' ? t('common.saving') : t('studio.saveChanges') }}
          </Button>
        </template>
      </PageHeader>

      <div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{{ t(kindLabelKeys[project.kind]) }}</span>
        <span v-if="headSha" class="font-mono">{{ t('admin.project.head', { sha: shortSha(headSha) }) }}</span>
        <span>{{ t('admin.project.draftRev', { revision }) }}</span>
        <span v-if="activeDirty" class="text-warning">{{ t('admin.project.unsaved') }}</span>
        <span v-else-if="saveState === 'saved'">{{ t('admin.project.saved') }}</span>
      </div>
      <ErrorAlert v-if="saveError" :error="saveError" :title="t('admin.project.saveFailed')" class="mb-4" />

      <div class="mb-4 flex gap-1 border-b border-border" role="tablist" :aria-label="t('admin.project.sectionsLabel')">
        <button
          v-for="name in ['files', 'history', 'releases'] as const"
          :key="name"
          role="tab"
          :aria-selected="tab === name"
          class="px-4 py-2 text-sm font-medium capitalize"
          :class="tab === name ? 'border-b-2 border-primary text-foreground' : 'text-muted-foreground hover:text-foreground'"
          @click="tab = name"
        >
          {{ name === 'files' ? t('admin.project.tabFiles') : name === 'history' ? t('admin.project.tabHistory') : t('admin.project.tabReleases') }}
        </button>
      </div>

      <!-- Files tab: tree + editor -->
      <div v-if="tab === 'files'" class="grid gap-4 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <nav :aria-label="t('admin.project.draftFilesLabel')" class="space-y-1">
          <button
            v-for="entry in files"
            :key="entry.path"
            class="block w-full truncate rounded px-2 py-1 text-left font-mono text-xs hover:bg-muted focus-visible:outline-offset-2"
            :class="activePath === entry.path ? 'bg-muted font-semibold' : ''"
            @click="openFile(entry.path)"
          >
            {{ entry.path }}
          </button>
        </nav>
        <div class="min-w-0 space-y-3">
          <div v-if="!activePath" class="text-sm text-muted-foreground">{{ t('admin.project.selectFile') }}</div>
          <template v-else>
            <div class="flex items-center justify-between gap-2">
              <p class="min-w-0 truncate font-mono text-sm">{{ activePath }}</p>
              <span v-if="!isEditable(activePath)" class="text-xs text-muted-foreground">{{ t('admin.project.binary') }}</span>
            </div>
            <CodeEditor
              v-if="isEditable(activePath)"
              :model-value="activeContent"
              :path="activePath"
              @update:model-value="onEditorChange"
            />
            <textarea
              v-else
              :value="activeContent"
              readonly
              class="h-64 w-full rounded-md border border-border bg-muted/40 p-3 font-mono text-xs"
              :aria-label="t('admin.project.binaryPreviewLabel')"
            ></textarea>
          </template>
        </div>
      </div>

      <!-- History tab -->
      <div v-else-if="tab === 'history'" class="space-y-4">
        <form class="flex flex-wrap items-end gap-2" @submit.prevent="commitDraft">
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ t('admin.project.commitNote') }}</span>
            <Input v-model="commitNote" :placeholder="t('admin.project.commitPlaceholder')" :maxlength="2000" class="min-w-64" />
          </label>
          <Button type="submit" data-testid="project-commit" :disabled="committing || files.length === 0">
            {{ committing ? t('admin.project.committing') : t('admin.project.commitDraft') }}
          </Button>
        </form>
        <LoadingState v-if="tabLoading" />
        <EmptyState v-else-if="history.length === 0" :title="t('admin.project.noCommits')" :description="t('admin.project.noCommitsBody')" />
        <ul v-else class="space-y-2">
          <li v-for="record in history" :key="record.sha" class="flex flex-wrap items-baseline gap-x-3 border-b border-border pb-2">
            <span class="font-mono text-sm font-semibold">{{ shortSha(record.sha) }}</span>
            <span class="min-w-0 flex-1 break-words text-sm">{{ record.note }}</span>
            <span class="text-xs text-muted-foreground">{{ record.createdAt ? formatDateTime(record.createdAt) : '' }}</span>
          </li>
        </ul>
      </div>

      <!-- Releases tab -->
      <div v-else class="space-y-4">
        <LoadingState v-if="tabLoading" />
        <EmptyState v-else-if="releases.length === 0" :title="t('admin.project.noReleases')" :description="t('admin.project.noReleasesBody')" />
        <ul v-else class="space-y-2">
          <li v-for="release in releases" :key="release.id" class="flex flex-wrap items-baseline gap-x-3 border-b border-border pb-2">
            <span class="font-semibold">v{{ release.version }}</span>
            <span class="font-mono text-sm">{{ shortSha(release.commitSha) }}</span>
            <span class="min-w-0 flex-1 break-words text-sm text-muted-foreground">{{ release.notes || '' }}</span>
          </li>
        </ul>
        <form
          v-if="headSha"
          class="flex flex-wrap items-end gap-2"
          @submit.prevent="projectsApi.publish(projectId, headSha, '').then(() => loadTab('releases'))"
        >
          <Button type="submit" variant="outline" data-testid="project-publish">{{ t('admin.project.publishHead') }}</Button>
        </form>
      </div>

      <ImportDialog v-if="importOpen" :project-id="projectId" @applied="onImportApplied" @close="importOpen = false" />
    </template>
  </PageContainer>
</template>
