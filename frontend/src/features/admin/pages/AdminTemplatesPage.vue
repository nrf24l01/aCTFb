<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import OperatorLoadFailure from '@/features/admin/platform/OperatorLoadFailure.vue'
import { templatesApi } from '@/features/templates/api'
import { useSession } from '@/features/auth/session'
import { formatDateTime } from '@/shared/lib/format'
import type { DeploymentTemplate } from '@/shared/types/api'

const { t } = useI18n()
const { state } = useSession()
const router = useRouter()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)
const items = ref<DeploymentTemplate[]>([])
const total = ref(0)
const query = ref('')
const loading = ref(false)
const creating = ref(false)
const error = ref<unknown>(null)
const createError = ref<unknown>(null)

const canCreate = computed(() => isAdmin.value && error.value === null)

async function load() {
  if (!isAdmin.value) return
  loading.value = true
  error.value = null
  try {
    const page = await templatesApi.list(100, 0, query.value.trim())
    items.value = page.items
    total.value = page.total
  } catch (caught) {
    items.value = []
    total.value = 0
    error.value = caught
  } finally {
    loading.value = false
  }
}

async function createTemplate() {
  creating.value = true
  createError.value = null
  try {
    const template = await templatesApi.create()
    await router.push(`/admin/templates/${template.uuid}`)
  } catch (caught) {
    createError.value = caught
  } finally {
    creating.value = false
  }
}

void load()
</script>

<template>
  <PageContainer>
    <PageHeader :title="t('admin.templatesPage.heading')">
      <template #actions>
        <Button v-if="canCreate && items.length > 0" :disabled="creating" @click="createTemplate">
          {{ creating ? t('admin.templatesPage.creating') : t('admin.templatesPage.newTemplate') }}
        </Button>
      </template>
    </PageHeader>

    <EmptyState
      v-if="!isAdmin"
      :title="t('admin.adminOnlyTitle')"
      :description="t('admin.templatesPage.adminOnlyBody')"
    />

    <template v-else>
      <ErrorAlert v-if="createError" :error="createError" :title="t('admin.templatesPage.createFailed')" class="mb-4" />
      <LoadingState v-if="loading && items.length === 0" />
      <OperatorLoadFailure
        v-else-if="error"
        :error="error"
        :feature="t('admin.templatesPage.feature')"
        :title="t('admin.templatesPage.loadFailed')"
        :disabled-title="t('admin.templatesPage.disabledTitle')"
      >
        <Button variant="ghost" class="mt-2" @click="load">{{ t('common.retry') }}</Button>
      </OperatorLoadFailure>

      <template v-else>
        <form class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="load">
          <Input
            v-model="query"
            type="search"
            :aria-label="t('admin.templatesPage.searchLabel')"
            :placeholder="t('admin.templatesPage.searchPlaceholder')"
            :maxlength="128"
            class="max-w-sm"
          />
          <Button type="submit" variant="outline" :disabled="loading">{{ t('common.search') }}</Button>
          <span v-if="!loading" class="text-xs text-muted-foreground">{{ t('admin.templatesPage.count', { count: total }, total) }}</span>
        </form>

        <EmptyState
          v-if="items.length === 0"
          :title="t('admin.templatesPage.empty')"
          :description="query.trim()
            ? t('admin.templatesPage.emptySearch')
            : t('admin.templatesPage.emptyBody')"
        >
          <Button variant="outline" :disabled="creating" @click="createTemplate">
            {{ creating ? t('admin.templatesPage.creating') : t('admin.templatesPage.newTemplate') }}
          </Button>
        </EmptyState>

        <div v-else>
          <div
            class="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_10rem] gap-4 border-b border-border px-3 py-2 text-sm text-muted-foreground lg:grid"
            aria-hidden="true"
          >
            <span>{{ t('admin.templatesPage.template') }}</span><span>{{ t('admin.templatesPage.descriptionHead') }}</span><span>{{ t('admin.templatesPage.updated') }}</span>
          </div>
          <RouterLink
            v-for="template in items"
            :key="template.uuid"
            :to="`/admin/templates/${template.uuid}`"
            class="grid min-w-0 gap-2 border-b border-border px-3 py-3 hover:bg-muted focus-visible:outline-offset-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_10rem] lg:items-baseline lg:gap-4"
          >
            <div class="min-w-0">
              <h2 class="break-words text-base font-semibold">{{ template.name }}</h2>
              <p class="break-words font-mono text-xs text-muted-foreground">{{ template.slug }}</p>
            </div>
            <p class="min-w-0 break-words text-sm text-muted-foreground">
              {{ template.description || t('admin.templatesPage.noDescription') }}
            </p>
            <p class="text-xs text-muted-foreground">
              <span class="lg:hidden">{{ t('admin.templatesPage.updatedPrefix') }}</span>{{ formatDateTime(template.updatedAt) }}
            </p>
          </RouterLink>
        </div>
      </template>
    </template>
  </PageContainer>
</template>