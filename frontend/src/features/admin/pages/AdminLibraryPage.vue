<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { projectsApi } from '@/features/projects/api'
import { useSession } from '@/features/auth/session'
import { formatDateTime } from '@/shared/lib/format'
import type { Project, ProjectKind } from '@/shared/types/api'

const { t } = useI18n()
const { state } = useSession()
const router = useRouter()
const isStaff = computed(() => state.user?.roles.includes('admin') ?? false)

const items = ref<Project[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref<unknown>(null)
const createOpen = ref(false)
const creating = ref(false)
const createError = ref<unknown>(null)

const draftSlug = ref('')
const draftName = ref('')
const draftKind = ref<ProjectKind>('TASK')
const draftDescription = ref('')

const kindLabels: Record<ProjectKind, string> = {
  TASK: 'admin.library.kindTask',
  PENTEST: 'admin.library.kindPentest',
  ATTACK_DEFENSE: 'admin.library.kindAttackDefense',
  ENVIRONMENT: 'admin.library.kindEnvironment',
  COMPONENT: 'admin.library.kindComponent',
  TEST_SUITE: 'admin.library.kindTestSuite',
}

async function load() {
  if (!isStaff.value) return
  loading.value = true
  error.value = null
  try {
    const page = await projectsApi.list(50, 0)
    items.value = page.items
    total.value = page.total
  } catch (caught) {
    items.value = []
    total.value = 0
    error.value = caught
  } finally {
    loading.value = false
  }
}

function openCreate() {
  draftSlug.value = ''
  draftName.value = ''
  draftKind.value = 'TASK'
  draftDescription.value = ''
  createError.value = null
  createOpen.value = true
}

async function createProject() {
  creating.value = true
  createError.value = null
  try {
    const created = await projectsApi.create({
      slug: draftSlug.value.trim(),
      name: draftName.value.trim() || draftSlug.value.trim(),
      kind: draftKind.value,
      description: draftDescription.value.trim(),
    })
    createOpen.value = false
    await router.push(`/admin/projects/${created.id}`)
  } catch (caught) {
    createError.value = caught
  } finally {
    creating.value = false
  }
}

void load()
</script>

<template>
  <PageContainer>
    <PageHeader :title="t('navigation.library')">
      <template #actions>
        <Button v-if="isStaff" data-testid="library-new-project" @click="openCreate">{{ t('admin.library.newProject') }}</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isStaff"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.library.adminOnlyBody')"
    />

    <template v-else>
      <ErrorAlert v-if="error && !loading" :error="error" :title="t('admin.library.loadFailed')" class="mb-4" />
      <LoadingState v-if="loading && items.length === 0" />

      <template v-else>
        <div class="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
          <span>{{ t('admin.library.count', { count: total }, total) }}</span>
        </div>

        <EmptyState
          v-if="items.length === 0 && !loading"
          :title="t('admin.library.empty')"
          :description="t('admin.library.emptyBody')"
        >
          <Button variant="outline" @click="openCreate">{{ t('admin.library.newProject') }}</Button>
        </EmptyState>

        <div v-else>
          <div
            class="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,6rem)_minmax(0,8rem)_minmax(0,9rem)] gap-4 border-b border-border px-3 py-2 text-sm text-muted-foreground lg:grid"
            aria-hidden="true"
          >
            <span>{{ t('admin.library.project') }}</span><span>{{ t('admin.library.kind') }}</span><span>{{ t('admin.library.draftState') }}</span><span>{{ t('admin.templatesPage.updated') }}</span>
          </div>
          <RouterLink
            v-for="project in items"
            :key="project.id"
            :to="`/admin/projects/${project.id}`"
            class="grid min-w-0 gap-2 border-b border-border px-3 py-3 hover:bg-muted focus-visible:outline-offset-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,6rem)_minmax(0,8rem)_minmax(0,9rem)] lg:items-baseline lg:gap-4"
          >
            <div class="min-w-0">
              <h2 class="break-words text-base font-semibold">{{ project.name }}</h2>
              <p class="break-words font-mono text-xs text-muted-foreground">{{ project.slug }}</p>
            </div>
            <p class="text-sm text-muted-foreground">{{ t(kindLabels[project.kind]) }}</p>
            <p class="text-sm text-muted-foreground">{{ project.archivedAt ? t('admin.library.archived') : t('admin.library.draft') }}</p>
            <p class="text-xs text-muted-foreground">
              <span class="lg:hidden">{{ t('admin.templatesPage.updatedPrefix') }}</span>{{ formatDateTime(project.updatedAt) }}
            </p>
          </RouterLink>
        </div>
      </template>
    </template>

    <!-- New project dialog -->
    <div
      v-if="createOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="t('admin.library.newProject')"
      @click.self="createOpen = false"
    >
      <form
        class="w-full max-w-md space-y-4 rounded-lg border border-border bg-background p-6"
        @submit.prevent="createProject"
      >
        <h2 class="text-lg font-semibold">{{ t('admin.library.newProject') }}</h2>
        <ErrorAlert v-if="createError" :error="createError" :title="t('admin.library.createFailed')" />
        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ t('studio.boardEditor.name') }}</span>
          <Input v-model="draftName" required :maxlength="200" :placeholder="t('admin.library.namePlaceholder')" />
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ t('admin.library.slug') }}</span>
          <Input
            v-model="draftSlug"
            required
            pattern="[a-z0-9][a-z0-9-]{0,63}"
            placeholder="welcome-lab"
            class="font-mono"
          />
          <span class="text-xs text-muted-foreground">{{ t('admin.library.slugHint') }}</span>
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ t('admin.library.kind') }}</span>
          <select v-model="draftKind" class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm">
            <option value="TASK">{{ t('admin.library.kindTask') }}</option>
            <option value="ENVIRONMENT">{{ t('admin.library.kindEnvironment') }}</option>
            <option value="PENTEST">{{ t('admin.library.kindPentest') }}</option>
            <option value="ATTACK_DEFENSE">{{ t('admin.library.kindAttackDefense') }}</option>
            <option value="COMPONENT">{{ t('admin.library.kindComponent') }}</option>
            <option value="TEST_SUITE">{{ t('admin.library.kindTestSuite') }}</option>
          </select>
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ t('studio.description') }}</span>
          <Input v-model="draftDescription" :maxlength="20000" :placeholder="t('common.optional')" />
        </label>
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" :disabled="creating" @click="createOpen = false">{{ t('common.cancel') }}</Button>
          <Button type="submit" :disabled="creating || !draftSlug.trim()">
            {{ creating ? t('admin.templatesPage.creating') : t('admin.library.createProject') }}
          </Button>
        </div>
      </form>
    </div>
  </PageContainer>
</template>
