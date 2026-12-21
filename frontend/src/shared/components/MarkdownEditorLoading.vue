<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <p
    data-slot="markdown-editor-loading"
    role="status"
    class="border border-input px-2.5 py-2 text-xs text-muted-foreground"
  >
    {{ t('common.markdownEditor.loading') }}
  </p>
</template>
