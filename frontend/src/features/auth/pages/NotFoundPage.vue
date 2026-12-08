<script setup lang="ts">
import { Button } from '@/components/ui/button'
import PageContainer from '@/components/layout/PageContainer.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
</script>

<template>
  <PageContainer bounded>
    <EmptyState
      title="Page not found"
      description="The page or board link you opened does not exist. Check the address, or start from the board catalog."
    >
      <div class="flex flex-wrap gap-2">
        <Button as-child>
          <RouterLink to="/boards">Back to boards</RouterLink>
        </Button>
        <Button as-child variant="outline">
          <RouterLink to="/">Open the introduction</RouterLink>
        </Button>
      </div>
    </EmptyState>
  </PageContainer>
</template>
