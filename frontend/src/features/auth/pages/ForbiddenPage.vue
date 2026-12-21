<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import PageContainer from '@/components/layout/PageContainer.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import { useSession } from '@/features/auth/session'

const { t } = useI18n()
const { state } = useSession()
const signedIn = computed(() => state.status === 'authenticated')
</script>

<template>
  <PageContainer bounded>
    <EmptyState
      :title="t('auth.accessDenied')"
      :description="t('auth.accessDeniedBody')"
    >
      <div class="flex flex-wrap gap-2">
        <Button as-child variant="outline">
          <RouterLink to="/boards">{{ t('navigation.backToBoards') }}</RouterLink>
        </Button>
        <Button v-if="!signedIn" as-child>
          <RouterLink to="/sign-in">{{ t('auth.signIn') }}</RouterLink>
        </Button>
      </div>
    </EmptyState>
  </PageContainer>
</template>
