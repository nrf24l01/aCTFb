<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import { useSession } from '@/features/auth/session'
import { siteApi } from '@/features/site/api'
import { renderMarkdown } from '@/shared/lib/markdown'
import type { SitePublic } from '@/shared/types/api'

const { t } = useI18n()
const { state } = useSession()
const site = ref<SitePublic | null>(null)
const loading = ref(true)
const error = ref<unknown>(null)

const authenticated = computed(() => state.status === 'authenticated')
// renderMarkdown already escapes raw HTML and allowlists URL protocols before
// this string is bound. Never pass unrendered Markdown to v-html.
const intro = computed(() => renderMarkdown(site.value?.introMarkdown ?? ''))
const hasIntro = computed(() => Boolean(site.value?.introMarkdown.trim()))

async function load() {
  loading.value = true
  error.value = null
  try {
    site.value = await siteApi.getPublic()
  } catch (caught) {
    error.value = caught
  } finally {
    loading.value = false
  }
}

void load()
</script>

<template>
  <div class="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
    <LoadingState v-if="loading" :rows="5" />

    <ErrorAlert v-else-if="error" :error="error" :title="t('common.landing.loadFailed')">
      <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
    </ErrorAlert>

    <template v-else>
      <header class="border-b border-border pb-6">
        <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('common.landing.eyebrow') }}</p>
        <h1 class="mt-2 text-3xl font-semibold tracking-tight">{{ site?.title || t('common.landing.welcome') }}</h1>
        <p v-if="site && !site.published" class="mt-3 text-sm text-muted-foreground">
          {{ t('common.landing.unpublished') }}
        </p>
      </header>

      <template v-if="site && site.published">
        <!-- Sanitised by renderMarkdown (raw HTML disabled, URL protocols allowlisted). -->
        <article v-if="hasIntro" class="markdown-body mt-6 space-y-4 text-sm" v-html="intro" />
        <p v-else class="mt-6 text-sm text-muted-foreground">
          {{ t('common.landing.empty') }}
        </p>
      </template>

      <div class="mt-10 flex flex-wrap gap-2 border-t border-border pt-6">
        <Button as-child>
          <RouterLink to="/boards">{{ t('common.landing.browseBoards') }}</RouterLink>
        </Button>
        <template v-if="authenticated">
          <Button as-child variant="outline">
            <RouterLink to="/profile">{{ state.user?.username ?? t('navigation.profile') }}</RouterLink>
          </Button>
        </template>
        <template v-else>
          <Button as-child variant="outline">
            <RouterLink to="/sign-in">{{ t('auth.signIn') }}</RouterLink>
          </Button>
          <Button as-child variant="ghost">
            <RouterLink to="/register">{{ t('auth.registerHeading') }}</RouterLink>
          </Button>
        </template>
      </div>
    </template>
  </div>
</template>
