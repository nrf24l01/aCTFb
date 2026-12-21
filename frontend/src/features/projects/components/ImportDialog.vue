<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import { projectsApi } from '@/features/projects/api'
import type { PackageClassification } from '@/shared/types/api'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ applied: []; close: [] }>()

const { t } = useI18n()
const step = ref<1 | 2>(1)
const file = ref<File | null>(null)
const analyzing = ref(false)
const analyzeError = ref<unknown>(null)
const plan = ref<PackageClassification | null>(null)
const staged = ref<{ importId: string; planHash: string } | null>(null)
const expectedRevision = ref(0)
const applying = ref(false)
const applyError = ref<unknown>(null)
const applied = ref(false)

async function analyze() {
  if (!file.value) return
  analyzing.value = true
  analyzeError.value = null
  plan.value = null
  staged.value = null
  try {
    // Load the current draft revision so apply uses the exact base.
    const draft = await projectsApi.draft(props.projectId)
    expectedRevision.value = draft.revision
    const result = await projectsApi.analyzeImport(file.value)
    // Older backends may serialize empty classifications with JSON null
    // instead of []; normalize so the template can index .length safely.
    for (const key of ['learnerFiles', 'staffFiles', 'buildFiles', 'dependencies', 'diagnostics'] as const) {
      if (!Array.isArray(result[key])) {
        ;(result as unknown as Record<string, unknown>)[key] = []
      }
    }
    plan.value = result
    staged.value = { importId: (result as ImportPlanResult).importId, planHash: (result as ImportPlanResult).planHash }
    step.value = 2
  } catch (caught) {
    analyzeError.value = caught
  } finally {
    analyzing.value = false
  }
}

async function applyToDraft() {
  applying.value = true
  applyError.value = null
  try {
    if (!plan.value || !staged.value) {
      throw new Error(t('admin.import.noStagedPlan'))
    }
    await projectsApi.applyImport(staged.value.importId, {
      projectId: props.projectId,
      expectedPlanHash: staged.value.planHash,
      expectedRevision: expectedRevision.value,
    })
    applied.value = true
    emit('applied')
  } catch (caught) {
    applyError.value = caught
  } finally {
    applying.value = false
  }
}

const severityLabel = (severity: string) =>
  severity === 'error' ? t('admin.import.severityError') : t('admin.import.severityWarning')

// ImportPlanResult extends the classification with the staging reference.
interface ImportPlanResult extends PackageClassification {
  importId: string
  planHash: string
  expiresAt: string
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    role="dialog"
    aria-modal="true"
    :aria-label="t('admin.import.title')"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-2xl space-y-4 rounded-lg border border-border bg-background p-6">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-semibold">{{ t('admin.import.title') }}</h2>
        <Button variant="ghost" @click="emit('close')">{{ t('common.close') }}</Button>
      </div>

      <!-- Step 1: choose file -->
      <div v-if="step === 1" class="space-y-4">
        <p class="text-sm text-muted-foreground">
          {{ t('admin.import.body') }}
        </p>
        <ErrorAlert v-if="analyzeError" :error="analyzeError" :title="t('admin.import.rejectedTitle')" />
        <input
          type="file"
          accept=".tar,.tar.gz,.tgz,.zip"
          class="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          :aria-label="t('admin.import.fileLabel')"
          @change="file = ($event.target as HTMLInputElement).files?.[0] ?? null"
        />
        <div class="flex justify-end gap-2">
          <Button variant="ghost" @click="emit('close')">{{ t('common.cancel') }}</Button>
          <Button :disabled="!file || analyzing" @click="analyze">
            {{ analyzing ? t('admin.import.analyzing') : t('admin.import.analyze') }}
          </Button>
        </div>
      </div>

      <!-- Step 2: review plan -->
      <div v-else class="space-y-4">
        <ErrorAlert v-if="applyError" :error="applyError" :title="t('admin.import.applyFailedTitle')" />
        <template v-if="plan">
          <div class="grid grid-cols-2 gap-2 text-sm">
            <div>
              <span class="block text-muted-foreground">{{ t('admin.import.detectedRoot') }}</span>
              <span class="font-semibold">{{ plan.root.kind || t('admin.import.componentSources') }}</span>
              <span v-if="plan.root.slug" class="ml-2 font-mono text-xs text-muted-foreground">{{ plan.root.slug }}</span>
            </div>
            <div>
              <span class="block text-muted-foreground">{{ t('admin.import.counts') }}</span>
              <span>{{ t('admin.import.countsValue', {
                learner: plan.learnerFiles.length,
                staff: plan.staffFiles.length,
                build: plan.buildFiles.length,
              }) }}</span>
            </div>
          </div>

          <div v-if="plan.diagnostics && plan.diagnostics.length > 0" class="space-y-1">
            <h3 class="text-sm font-semibold">{{ t('admin.import.issues') }}</h3>
            <ul class="space-y-1">
              <li v-for="(diag, index) in plan.diagnostics" :key="index" class="text-sm">
                <span :class="diag.severity === 'error' ? 'text-destructive' : 'text-warning'">
                  {{ severityLabel(diag.severity) }} {{ diag.code }}
                </span>
                <span v-if="diag.path" class="ml-1 font-mono text-xs">{{ diag.path }}</span>
                <span class="ml-1 text-muted-foreground">— {{ diag.message }}</span>
                <span v-if="diag.repair" class="ml-1 text-xs text-muted-foreground">{{ t('admin.import.repair', { repair: diag.repair }) }}</span>
              </li>
            </ul>
          </div>

          <div class="grid gap-2 text-xs sm:grid-cols-3">
            <div>
              <h3 class="mb-1 font-semibold">{{ t('admin.import.learnerVisible') }}</h3>
              <ul class="font-mono text-muted-foreground">
                <li v-for="path in plan.learnerFiles" :key="path" class="truncate">{{ path }}</li>
                <li v-if="plan.learnerFiles.length === 0" class="text-muted-foreground">{{ t('common.none') }}</li>
              </ul>
            </div>
            <div>
              <h3 class="mb-1 font-semibold">{{ t('admin.import.staffOnly') }}</h3>
              <ul class="font-mono text-muted-foreground">
                <li v-for="path in plan.staffFiles.slice(0, 8)" :key="path" class="truncate">{{ path }}</li>
                <li v-if="plan.staffFiles.length > 8" class="text-muted-foreground">{{ t('admin.import.more', { count: plan.staffFiles.length - 8 }) }}</li>
              </ul>
            </div>
            <div>
              <h3 class="mb-1 font-semibold">{{ t('admin.import.buildContext') }}</h3>
              <ul class="font-mono text-muted-foreground">
                <li v-for="path in plan.buildFiles.slice(0, 8)" :key="path" class="truncate">{{ path }}</li>
                <li v-if="plan.buildFiles.length > 8" class="text-muted-foreground">{{ t('admin.import.more', { count: plan.buildFiles.length - 8 }) }}</li>
              </ul>
            </div>
          </div>

          <div class="flex justify-end gap-2">
            <Button variant="ghost" @click="step = 1">{{ t('common.back') }}</Button>
            <Button :disabled="applying || plan.diagnostics?.some((d) => d.severity === 'error')" @click="applyToDraft">
              {{ applying ? t('admin.import.applying') : t('admin.import.apply') }}
            </Button>
          </div>
        </template>
        <p v-if="applied" class="text-sm text-success">{{ t('admin.import.applied') }}</p>
      </div>
    </div>
  </div>
</template>
