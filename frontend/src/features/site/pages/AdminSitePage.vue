<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import LoadingState from '@/components/layout/LoadingState.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { useSession } from '@/features/auth/session'
import { siteApi } from '@/features/site/api'
import { SITE_INTRO_MAX_CHARACTERS, validateDescriptionLength } from '@/shared/lib/text'
import { MarkdownEditorLazy } from '@/shared/components/MarkdownEditorLazy'
import { isApiError } from '@/shared/api/errors'
import ConfirmDialog from '@/components/layout/ConfirmDialog.vue'
import { useEditorPageGuard } from '@/features/admin/studio/useEditorPageGuard'

const { state } = useSession()
const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)

const form = reactive({
  title: '',
  introMarkdown: '',
  published: true,
})
const loading = ref(true)
const error = ref<unknown>(null)
const saveError = ref<unknown>(null)
const problems = ref<Record<string, string | undefined>>({})
const pending = ref(false)
const saved = ref(false)
// Fix G: the dirty state drives the inline save status (baseline vs current).
const baseline = ref('')
const snapshot = () => JSON.stringify(form)
const dirty = computed(() => !loading.value && baseline.value !== snapshot())
const guard = useEditorPageGuard(() => dirty.value)
let generation = 0
onBeforeUnmount(() => { generation += 1 })
// One live message, owned by the page form and rendered outside the editor, so
// an over-limit save is never a silent no-op in either editor mode.
const descriptionError = computed(() =>
  validateDescriptionLength(form.introMarkdown, SITE_INTRO_MAX_CHARACTERS),
)

// A "Saved." notice must not survive the next edit; it describes the last save,
// not the current unsaved form.
watch(
  () => [form.title, form.introMarkdown, form.published],
  () => {
    if (!loading.value) saved.value = false
  },
  { flush: 'sync' },
)

async function load() {
  const id = ++generation
  if (!isAdmin.value) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = null
  try {
    const site = await siteApi.adminGet()
    if (id !== generation) return
    form.title = site.title
    form.introMarkdown = site.introMarkdown
    form.published = site.published
    baseline.value = snapshot()
  } catch (caught) {
    if (id === generation) error.value = caught
  } finally {
    if (id === generation) loading.value = false
  }
}

async function save() {
  if (pending.value) return
  saveError.value = null
  saved.value = false
  problems.value = {
    title: form.title.trim() ? undefined : 'Enter a title.',
    description: validateDescriptionLength(form.introMarkdown, SITE_INTRO_MAX_CHARACTERS),
  }
  if (Object.values(problems.value).some(Boolean)) return

  pending.value = true
  const id = generation
  const submitted = snapshot()
  try {
    const site = await siteApi.update({
      title: form.title.trim(),
      introMarkdown: form.introMarkdown,
      published: form.published,
    })
    if (id !== generation) return
    if (snapshot() === submitted) {
      form.title = site.title
      form.introMarkdown = site.introMarkdown
      form.published = site.published
      baseline.value = snapshot()
      saved.value = true
    } else {
      baseline.value = submitted
    }
  } catch (caught) {
    if (id !== generation) return
    if (isApiError(caught)) {
      problems.value = { title: caught.fieldIssue('title') }
    }
    saveError.value = caught
  } finally {
    if (id === generation) pending.value = false
  }
}

void load()
</script>

<template>
  <PageContainer>
    <ConfirmDialog
      :open="guard.discardOpen.value"
      title="Discard site changes?"
      description="Your unsaved site introduction changes will be lost."
      confirm-label="Discard changes"
      destructive
      @update:open="(open) => { if (!open) guard.keepEditing() }"
      @confirm="guard.discardAndLeave"
    />
    <PageHeader title="Site" description="Organizer-controlled introduction shown on the public landing page." />

    <div v-if="!isAdmin" class="border border-border px-4 py-3 text-sm text-muted-foreground">
      A global admin can edit the site introduction.
    </div>

    <template v-else>
      <LoadingState v-if="loading" :rows="5" />
      <ErrorAlert v-else-if="error" :error="error" title="Could not load site settings">
        <Button variant="ghost" class="mt-2" @click="load">Retry</Button>
      </ErrorAlert>

      <form v-else class="authoring-home" novalidate @submit.prevent="save">
        <ErrorAlert v-if="saveError" :error="saveError" title="Could not save site settings" class="mb-3" />

        <div class="authoring-home-layout" data-slot="authoring-layout">
          <div class="authoring-main space-y-5" data-slot="authoring-main">
            <FormField label="Title" for-id="site-title" :error="problems.title">
              <Input id="site-title" v-model="form.title" maxlength="128" />
            </FormField>

            <div class="space-y-2">
              <p class="text-sm font-medium">Introduction</p>
              <p
                v-if="descriptionError"
                id="site-intro-error"
                role="alert"
                class="text-xs text-status-error-ink"
              >
                {{ descriptionError }}
              </p>
              <MarkdownEditorLazy
                id="site-intro"
                v-model="form.introMarkdown"
                label="Introduction Markdown"
                :max-length="SITE_INTRO_MAX_CHARACTERS"
                placeholder="# Welcome&#10;&#10;Write the CTF introduction in Markdown."
                :show-length-error="false"
                :invalid="Boolean(descriptionError)"
                :described-by="descriptionError ? 'site-intro-error' : undefined"
              />
              <p class="mt-1 text-xs text-muted-foreground">
                Markdown only. Raw HTML is escaped and links are limited to http, https, mailto and relative paths.
              </p>
            </div>
          </div>

          <div class="authoring-settings space-y-4" data-slot="authoring-settings">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Publication</p>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="form.published" />
              Published on the public landing page
            </label>

            <div class="flex flex-wrap items-center gap-3">
              <Button type="submit" :disabled="pending">{{ pending ? 'Saving…' : 'Save changes' }}</Button>
              <!-- Fix G: full save lifecycle beside the action — dirty before
                   the first save, saving in flight, saved for the acknowledged
                   revision, failed with the error shown below. -->
              <span
                v-if="pending"
                role="status"
                aria-live="polite"
                class="text-xs text-muted-foreground"
                data-slot="editor-save-state"
                data-state="saving"
              >Saving…</span>
              <span
                v-else-if="saved"
                role="status"
                aria-live="polite"
                class="text-xs text-status-success-ink"
                data-slot="editor-save-state"
                data-state="saved"
              >Saved.</span>
              <span
                v-else-if="saveError"
                role="status"
                aria-live="polite"
                class="text-xs text-status-error-ink"
                data-slot="editor-save-state"
                data-state="failed"
              >Not saved — fix the error and retry.</span>
              <span
                v-else-if="dirty"
                class="text-xs text-muted-foreground"
                data-slot="editor-save-state"
                data-state="dirty"
              >Unsaved changes.</span>
            </div>
          </div>
        </div>
      </form>
    </template>
  </PageContainer>
</template>
