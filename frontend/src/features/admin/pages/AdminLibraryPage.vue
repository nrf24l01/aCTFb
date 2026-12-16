<script setup lang="ts">
import { computed, ref } from 'vue'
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
import { formatDateTime, plural } from '@/shared/lib/format'
import type { Project, ProjectKind } from '@/shared/types/api'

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
  TASK: 'Task',
  PENTEST: 'Pentest',
  ATTACK_DEFENSE: 'Attack + defense',
  ENVIRONMENT: 'Environment',
  COMPONENT: 'Component',
  TEST_SUITE: 'Test suite',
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
    <PageHeader title="Library">
      <template #actions>
        <Button v-if="isStaff" data-testid="library-new-project" @click="openCreate">New project</Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isStaff"
      title="Administrator access required"
      description="The library lists authoring projects with their drafts and immutable releases."
    />

    <template v-else>
      <ErrorAlert v-if="error && !loading" :error="error" title="Could not load the library" class="mb-4" />
      <LoadingState v-if="loading && items.length === 0" />

      <template v-else>
        <div class="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
          <span>{{ plural(total, 'project') }}</span>
        </div>

        <EmptyState
          v-if="items.length === 0 && !loading"
          title="No projects yet"
          description="Create a project to author a task, environment or course package with local Git versioning."
        >
          <Button variant="outline" @click="openCreate">New project</Button>
        </EmptyState>

        <div v-else>
          <div
            class="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,6rem)_minmax(0,8rem)_minmax(0,9rem)] gap-4 border-b border-border px-3 py-2 text-sm text-muted-foreground lg:grid"
            aria-hidden="true"
          >
            <span>Project</span><span>Kind</span><span>Draft state</span><span>Updated</span>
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
            <p class="text-sm text-muted-foreground">{{ kindLabels[project.kind] }}</p>
            <p class="text-sm text-muted-foreground">{{ project.archivedAt ? 'Archived' : 'Draft' }}</p>
            <p class="text-xs text-muted-foreground">
              <span class="lg:hidden">Updated </span>{{ formatDateTime(project.updatedAt) }}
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
      aria-label="New project"
      @click.self="createOpen = false"
    >
      <form
        class="w-full max-w-md space-y-4 rounded-lg border border-border bg-background p-6"
        @submit.prevent="createProject"
      >
        <h2 class="text-lg font-semibold">New project</h2>
        <ErrorAlert v-if="createError" :error="createError" title="Could not create project" />
        <label class="block space-y-1">
          <span class="text-sm font-medium">Name</span>
          <Input v-model="draftName" required :maxlength="200" placeholder="Welcome lab" />
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">Slug</span>
          <Input
            v-model="draftSlug"
            required
            pattern="[a-z0-9][a-z0-9-]{0,63}"
            placeholder="welcome-lab"
            class="font-mono"
          />
          <span class="text-xs text-muted-foreground">Lowercase letters, digits and dashes.</span>
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">Kind</span>
          <select v-model="draftKind" class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm">
            <option value="TASK">Task</option>
            <option value="ENVIRONMENT">Environment</option>
            <option value="PENTEST">Pentest</option>
            <option value="ATTACK_DEFENSE">Attack + defense</option>
            <option value="COMPONENT">Component</option>
            <option value="TEST_SUITE">Test suite</option>
          </select>
        </label>
        <label class="block space-y-1">
          <span class="text-sm font-medium">Description</span>
          <Input v-model="draftDescription" :maxlength="20000" placeholder="Optional" />
        </label>
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" :disabled="creating" @click="createOpen = false">Cancel</Button>
          <Button type="submit" :disabled="creating || !draftSlug.trim()">
            {{ creating ? 'Creating…' : 'Create project' }}
          </Button>
        </div>
      </form>
    </div>
  </PageContainer>
</template>
