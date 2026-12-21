<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Skeleton } from '@/components/ui/skeleton'

withDefaults(defineProps<{ rows?: number }>(), { rows: 4 })

const { t } = useI18n()
</script>

<template>
  <div class="space-y-2" role="status" :aria-label="t('common.loading')">
    <Skeleton v-for="row in rows" :key="row" class="h-9 w-full rounded-none bg-muted" />
  </div>
</template>