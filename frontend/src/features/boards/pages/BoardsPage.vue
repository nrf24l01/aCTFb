<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
import type { BoardJoinResponse } from '@/shared/types/api'

const router = useRouter()
const route = useRoute()
const { authenticated, items, loading, loadingMore, error, hasMore, load, loadMore } = useBoardCatalog()

const joinOpen = ref(false)
const registeredNotice = computed(() => route.query.notice === 'registered')
const description = computed(() =>
  authenticated.value
    ? 'Boards you joined, plus published boards you can browse.'
    : 'Published boards you can browse. Sign in to join with an organizer code.',
)
const emptyDescription = computed(() =>
  authenticated.value
    ? 'Published boards appear here. Private boards are not listed until you join with the organizer code.'
    : 'Published public boards appear here. Sign in to see the boards you joined.',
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
  <PageContainer>
    <PageHeader title="Boards" :description="description">
      <template #actions>
        <Button v-if="authenticated" :disabled="loading" @click="openJoin">Join a board</Button>
        <Button v-else as-child>
          <RouterLink :to="{ name: 'sign-in', query: { redirect: '/boards' } }">Sign in to join</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <Alert v-if="registeredNotice" class="mb-6 rounded-none border-border bg-card">
      <AlertTitle>Account created</AlertTitle>
      <AlertDescription>Check your inbox if email verification is required for this deployment.</AlertDescription>
    </Alert>

    <LoadingState v-if="loading && items.length === 0" />

    <ErrorAlert v-else-if="error && items.length === 0" :error="error" title="Could not load boards">
      <Button variant="ghost" class="mt-2" @click="load(true)">Retry</Button>
    </ErrorAlert>

    <EmptyState v-else-if="items.length === 0" title="No boards yet" :description="emptyDescription" />

    <template v-else>
      <ul
        class="divide-y divide-border border border-border bg-card"
        data-slot="board-catalog"
        aria-label="Boards"
      >
        <li v-for="board in items" :key="board.uuid">
          <BoardCard :board="board" />
        </li>
      </ul>
      <ErrorAlert v-if="error" :error="error" title="Could not load more boards" class="mt-4">
        <Button variant="ghost" class="mt-2" @click="loadMore">Retry</Button>
      </ErrorAlert>
      <div v-if="hasMore" class="mt-4">
        <Button variant="outline" :disabled="loadingMore" @click="loadMore">
          {{ loadingMore ? 'Loading…' : 'Load more' }}
        </Button>
      </div>
    </template>

    <JoinBoardDialog v-model:open="joinOpen" @joined="onJoined" />
  </PageContainer>
</template>
