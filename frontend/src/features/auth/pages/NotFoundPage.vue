<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import PageContainer from '@/components/layout/PageContainer.vue'
import EmptyState from '@/components/layout/EmptyState.vue'

const { t } = useI18n()
</script>

<template>
  <PageContainer bounded>
    <EmptyState
      :title="t('common.pageNotFound')"
      :description="t('common.pageNotFoundBody')"
    >
      <div class="flex flex-wrap gap-2">
        <Button as-child>
          <RouterLink to="/boards">{{ t('navigation.backToBoards') }}</RouterLink>
        </Button>
        <Button as-child variant="outline">
          <RouterLink to="/">{{ t('navigation.openIntroduction') }}</RouterLink>
        </Button>
      </div>
    </EmptyState>
  </PageContainer>
</template>
