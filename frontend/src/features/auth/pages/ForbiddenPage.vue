<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import PageContainer from '@/components/layout/PageContainer.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import { useSession } from '@/features/auth/session'

const { state } = useSession()
const signedIn = computed(() => state.status === 'authenticated')
</script>

<template>
  <PageContainer bounded>
    <EmptyState
      title="Access denied"
      description="Your account does not have permission to view this page. The page itself may exist; this is an authorization decision, not a missing link."
    >
      <div class="flex flex-wrap gap-2">
        <Button as-child variant="outline">
          <RouterLink to="/boards">Back to boards</RouterLink>
        </Button>
        <Button v-if="!signedIn" as-child>
          <RouterLink to="/sign-in">Sign in</RouterLink>
        </Button>
      </div>
    </EmptyState>
  </PageContainer>
</template>
