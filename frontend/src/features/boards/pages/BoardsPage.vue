<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import BoardCard from '@/features/boards/components/BoardCard.vue'
import JoinBoardDialog from '@/features/boards/components/JoinBoardDialog.vue'
import { useBoardCatalog } from '@/features/boards/useBoardCatalog'
import { useContinueModule } from '@/features/boards/useContinueModule'
import type { BoardJoinResponse } from '@/shared/types/api'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const { authenticated, items, loading, loadingMore, error, hasMore, load, loadMore } = useBoardCatalog()
const { target: continueTarget } = useContinueModule()

const joinOpen = ref(false)
const boardSections = computed(() => {
  const joined = authenticated.value ? items.value.filter((board) => board.joined) : []
  const available = authenticated.value ? items.value.filter((board) => !board.joined) : items.value
  return [
    { key: 'joined', title: t('boards.myBoards'), boards: joined },
    { key: 'available', title: t('boards.catalog.available'), boards: available },
  ].filter((section) => section.boards.length > 0)
})
const registeredNotice = computed(() => route.query.notice === 'registered')
const description = computed(() =>
  authenticated.value
    ? t('boards.catalog.descriptionJoined')
    : t('boards.catalog.descriptionSignedOut'),
)
const emptyDescription = computed(() =>
  authenticated.value
    ? t('boards.catalog.emptyJoined')
    : t('boards.catalog.emptySignedOut'),
)

function openJoin() {
  if (!authenticated.value) {
    void router.push({ name: 'sign-in', query: { redirect: '/boards' } })
    return
  }
  joinOpen.value = true
}

async function onJoined(result: BoardJoinResponse) {
  joinOpen.value = false
  await router.push(`/boards/${result.boardUuid}`)
}
</script>

<template>
  <PageContainer class="max-w-[1200px]">
    <PageHeader :title="t('boards.catalog.title')" :description="description">
      <template #actions>
        <Button v-if="authenticated" :disabled="loading" @click="openJoin">{{ t('boards.joinBoard') }}</Button>
        <Button v-else as-child>
          <RouterLink :to="{ name: 'sign-in', query: { redirect: '/boards' } }">{{ t('boards.catalog.signInToJoin') }}</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <Alert v-if="registeredNotice" class="mb-6 rounded-none border-border bg-card">
      <AlertTitle>{{ t('boards.catalog.accountCreated') }}</AlertTitle>
      <AlertDescription>{{ t('boards.catalog.accountCreatedBody') }}</AlertDescription>
    </Alert>

    <LoadingState v-if="loading && items.length === 0" />

    <ErrorAlert v-else-if="error && items.length === 0" :error="error" :title="t('boards.catalog.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load(true)">{{ t('common.retry') }}</Button>
    </ErrorAlert>

    <EmptyState v-else-if="items.length === 0" :title="t('boards.noBoards')" :description="emptyDescription" />

    <template v-else>
      <!-- One compact resume row; only after the stored hint passed server revalidation. -->
      <RouterLink
        v-if="continueTarget"
        :to="continueTarget.path"
        class="mb-6 flex min-w-0 items-center justify-between gap-3 border border-border bg-card px-4 py-2.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        data-slot="continue-module"
      >
        <span class="min-w-0 truncate">
          <span class="font-semibold">{{ t('boards.catalog.continueWorking') }}</span>
          <span class="text-muted-foreground"> · {{ continueTarget.moduleName }}</span>
        </span>
        <span class="shrink-0 text-xs text-muted-foreground">{{ continueTarget.boardName }}</span>
      </RouterLink>

      <section
        v-for="section in boardSections"
        :key="section.key"
        class="mb-6"
        data-slot="board-section"
        :aria-labelledby="`boards-${section.key}-heading`"
      >
        <h2 :id="`boards-${section.key}-heading`" class="mb-3 text-base font-semibold">{{ section.title }}</h2>
        <ul class="divide-y divide-border border border-border bg-card" data-slot="board-catalog" :aria-label="section.title">
          <li v-for="board in section.boards" :key="board.uuid">
            <BoardCard :board="board" />
          </li>
        </ul>
      </section>
      <ErrorAlert v-if="error" :error="error" :title="t('boards.catalog.loadMoreFailed')" class="mt-4">
        <Button variant="ghost" class="mt-2" @click="loadMore">{{ t('common.retry') }}</Button>
      </ErrorAlert>
      <div v-if="hasMore" class="mt-4">
        <Button variant="outline" :disabled="loadingMore" @click="loadMore">
          {{ loadingMore ? t('common.loading') : t('boards.loadMore') }}
        </Button>
      </div>
    </template>

    <JoinBoardDialog v-model:open="joinOpen" @joined="onJoined" />
  </PageContainer>
</template>
