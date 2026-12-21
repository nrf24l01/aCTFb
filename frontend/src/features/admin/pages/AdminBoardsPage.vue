<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { useSession } from '@/features/auth/session'
import { accessModeLabel, participationLabel } from '@/features/boards/accessMode'
import { formatDateTime } from '@/shared/lib/format'
import type { Board } from '@/shared/types/api'

const { t } = useI18n()
const route = useRoute()
const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const items = ref<Board[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref<unknown>(null)
const query = ref(typeof route.query.q === 'string' ? route.query.q : '')
let requestId = 0
onBeforeUnmount(() => { requestId += 1 })

const hasMore = computed(() => items.value.length < total.value)

async function load(reset = true) {
  if (!isAdmin.value) return
  const id = ++requestId
  loading.value = true
  error.value = null
  try {
    const page = await boardsApi.listAdminBoards({
      limit: 50,
      offset: reset ? 0 : items.value.length,
      query: query.value.trim() || undefined,
    })
    if (id !== requestId) return
    items.value = reset ? page.items : [...items.value, ...page.items]
    total.value = page.total
  } catch (caught) {
    if (id === requestId) error.value = caught
  } finally {
    if (id === requestId) loading.value = false
  }
}

watch(() => state.user?.uuid, () => {
  requestId += 1
  items.value = []
  total.value = 0
  void load()
}, { immediate: true })
</script>

<template>
  <PageContainer>
    <PageHeader :title="t('boards.catalog.title')">
      <template #actions>
        <Button v-if="isAdmin" as-child><RouterLink to="/admin/boards/new">{{ t('admin.boardsAdmin.create') }}</RouterLink></Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.boardsAdmin.adminOnlyBody')"
    />

    <template v-else>
      <form class="mb-5 flex flex-wrap items-center gap-2" @submit.prevent="load(true)">
        <Input v-model="query" type="search" :aria-label="t('admin.boardsAdmin.search')" :placeholder="t('admin.boardsAdmin.search')" :maxlength="128" class="max-w-sm" />
        <Button type="submit" variant="outline" :disabled="loading">{{ t('common.search') }}</Button>
      </form>
      <LoadingState v-if="loading && items.length === 0" />
      <ErrorAlert v-else-if="error" :error="error" :title="t('admin.boardsAdmin.loadFailed')">
        <Button variant="ghost" class="mt-2" @click="load(true)">{{ t('common.retry') }}</Button>
      </ErrorAlert>
      <EmptyState
        v-else-if="items.length === 0"
        :title="t('admin.boardsAdmin.empty')"
        :description="query.trim() ? t('admin.boardsAdmin.emptySearch') : t('admin.boardsAdmin.emptyBody')"
      >
        <Button as-child><RouterLink to="/admin/boards/new">{{ t('admin.boardsAdmin.create') }}</RouterLink></Button>
      </EmptyState>

      <div v-else>
        <div class="hidden grid-cols-[minmax(0,1fr)_8rem_9rem_8rem_5rem] gap-4 border-b border-border px-3 py-2 text-sm text-muted-foreground lg:grid" aria-hidden="true">
          <span>{{ t('boards.board') }}</span><span>{{ t('admin.boardsAdmin.state') }}</span><span>{{ t('admin.boardsAdmin.access') }}</span><span>{{ t('admin.boardsAdmin.participation') }}</span><span class="text-right">{{ t('admin.boardsAdmin.modules') }}</span>
        </div>
        <RouterLink
          v-for="board in items"
          :key="board.uuid"
          :to="`/admin/boards/${board.uuid}`"
          class="grid min-w-0 gap-3 border-b border-border px-3 py-3 hover:bg-muted focus-visible:outline-offset-2 lg:grid-cols-[minmax(0,1fr)_8rem_9rem_8rem_5rem] lg:items-center lg:gap-4"
        >
          <div class="min-w-0">
            <h2 class="break-words text-base font-semibold">{{ board.name }}</h2>
            <p class="break-words text-sm text-muted-foreground">{{ board.slug }}</p>
            <p v-if="board.startsAt || board.endsAt" class="mt-1 text-xs text-muted-foreground">
              <span v-if="board.startsAt">{{ formatDateTime(board.startsAt) }}</span>
              <span v-if="board.startsAt && board.endsAt"> – </span>
              <span v-if="board.endsAt">{{ formatDateTime(board.endsAt) }}</span>
            </p>
          </div>
          <StatusPill :status="board.status" />
          <span class="text-sm text-muted-foreground">{{ accessModeLabel(board.accessMode) }}</span>
          <span class="text-sm text-muted-foreground">{{ participationLabel(board.participationMode) }}</span>
          <span class="text-sm tabular-nums lg:text-right"><span class="lg:hidden">{{ t('boards.modules', { count: board.modulesCount }, board.modulesCount) }}</span><span class="hidden lg:inline">{{ board.modulesCount }}</span></span>
        </RouterLink>
        <Button v-if="hasMore" variant="outline" :disabled="loading" @click="load(false)">
          {{ loading ? t('common.loading') : t('boards.loadMore') }}
        </Button>
      </div>
    </template>

  </PageContainer>
</template>
