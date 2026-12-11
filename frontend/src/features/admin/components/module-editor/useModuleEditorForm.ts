import { computed, nextTick, reactive, ref } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { parseDateWindow, validateModuleName } from '@/features/admin/validation'
import { formatDateTimeLocal } from '@/shared/lib/format'
import { DESCRIPTION_MAX_CHARACTERS, validateDescriptionLength } from '@/shared/lib/text'
import { isApiError } from '@/shared/api/errors'
import type { AdminModule, Audience, ModuleType, TaskType } from '@/shared/types/api'

/**
 * Single source of truth for the module settings form.
 *
 * Both surfaces render it: the `ModuleEditorDialog` (kept for entry-point
 * compatibility) and the dedicated `AdminModuleEditorPage`. The state, the
 * validation and the request builder live here exactly once, so the wire
 * contract cannot drift between them.
 *
 * Invariants preserved from the dialog implementation:
 * - a module has one format, immutable after creation; an installed plugin
 *   format keeps exactly the task types its provider declared;
 * - a legacy mixed module is never resolved implicitly: an unrelated save
 *   leaves its types untouched, and only an explicit choice narrows it;
 * - the persisted instance policy is the source of truth and is sent back as-is;
 * - nothing is auto-saved, and a failure keeps the whole draft.
 */

export type ModuleFormatKey = 'FLAG' | 'MANUAL' | 'INSTANCE' | 'PENTEST' | 'ATTACK_DEFENSE' | 'EXTENSION'

// Only formats backed by a native workflow are offered for a NEW module. An
// installed plugin format is not a free-form choice: it needs registered
// capability metadata, so an existing EXTENSION module is edited in place with
// its format read-only instead of being re-mapped to a native type.
export const moduleFormats: Array<{ key: ModuleFormatKey; label: string; type: ModuleType; allowed: TaskType[] }> = [
  { key: 'FLAG', label: 'Flag challenges', type: 'TASKS', allowed: ['FLAG'] },
  { key: 'MANUAL', label: 'Manual review', type: 'TASKS', allowed: ['MANUAL'] },
  { key: 'INSTANCE', label: 'Instance tasks', type: 'TASKS', allowed: ['INSTANCE'] },
  { key: 'PENTEST', label: 'Pentest', type: 'PENTEST', allowed: ['PENTEST_REPORT'] },
  { key: 'ATTACK_DEFENSE', label: 'Attack & Defense', type: 'ATTACK_DEFENSE', allowed: ['EXPLOIT', 'PATCH'] },
]

export function formatForModule(module: AdminModule | null | undefined): ModuleFormatKey {
  if (!module) return 'FLAG'
  if (module.type === 'EXTENSION') return 'EXTENSION'
  if (module.type === 'PENTEST') return 'PENTEST'
  if (module.type === 'ATTACK_DEFENSE') return 'ATTACK_DEFENSE'
  const single = module.allowedTaskTypes.length === 1 ? module.allowedTaskTypes[0] : undefined
  if (single === 'MANUAL') return 'MANUAL'
  if (single === 'INSTANCE') return 'INSTANCE'
  return 'FLAG'
}

export interface ModuleEditorContext {
  /** The board the module belongs to. */
  boardUuid: () => string
  /** The persisted module when editing, null when creating. */
  module: () => AdminModule | null
  /** Board audiences; the page/dialog loads the real list. */
  audiences?: () => Audience[]
}

export type ModuleEditor = ReturnType<typeof useModuleEditorForm>

export function useModuleEditorForm(context: ModuleEditorContext) {
  const form = reactive({
    name: '',
    description: '',
    format: 'FLAG' as ModuleFormatKey,
    legacyTaskType: '' as TaskType | '',
    audienceMode: 'EVERYONE' as 'EVERYONE' | 'SELECTED',
    audienceUuids: [] as string[],
    enabled: true,
    order: 0,
    startsAt: '',
    endsAt: '',
    instanceMaxConcurrent: 1,
    instanceDefaultTtlHours: 1,
    instanceMaxTtlHours: 4,
    instanceResetEnabled: true,
    instanceExtensionEnabled: true,
    instanceExtensionMinutes: 30,
    instanceExtensionMaxCount: 3,
  })
  const problems = ref<Record<string, string | undefined>>({})
  const error = ref<unknown>(null)
  const pending = ref(false)
  /** Dirty-check baseline; replaced on load and after a successful write. */
  const baseline = ref('')

  const isEdit = computed(() => Boolean(context.module()))
  const module = computed(() => context.module())
  const isLegacyMixed = computed(() => Boolean(context.module()?.legacyMixed))
  const selectedFormat = computed(
    () => moduleFormats.find((entry) => entry.key === form.format) ?? moduleFormats[0],
  )
  const isExtension = computed(() => form.format === 'EXTENSION')
  // Read-only identity for an installed plugin module. No new extension selector
  // is invented: the value is the actual stored type, key and task-type list.
  const extensionLabel = computed(
    () => `Extension: ${context.module()?.extensionKey || 'unknown'} (unavailable)`,
  )
  const isInstance = computed(() => form.format === 'INSTANCE')
  // One live message, owned by the form and rendered outside the editor, so an
  // over-limit save is never a silent no-op in either editor mode.
  const descriptionError = computed(() =>
    validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
  )

  /** Dirty-check snapshot. Contains no secrets: module settings are metadata. */
  function snapshot() {
    return { ...form }
  }

  function isDirty(): boolean {
    return JSON.stringify(snapshot()) !== baseline.value
  }

  /** Re-baselines the dirty check after a load or a successful server write. */
  function markClean() {
    baseline.value = JSON.stringify(snapshot())
  }

  /**
   * Loads the form from the current context. Called when a dialog opens or a
   * page finishes loading its module; it is the only initialiser, so both
   * surfaces start from identical values.
   */
  function reset() {
    const module = context.module()
    form.name = module?.name ?? ''
    form.description = module?.description ?? ''
    form.format = formatForModule(module)
    // Never preselect a type: an unrelated name/enabled save must not silently
    // resolve a legacy mixed module. Only an explicit choice narrows it.
    form.legacyTaskType = ''
    form.audienceMode = module && module.audienceUuids.length > 0 ? 'SELECTED' : 'EVERYONE'
    form.audienceUuids = [...(module?.audienceUuids ?? [])]
    form.enabled = module?.enabled ?? true
    form.order = module?.order ?? 0
    form.instanceMaxConcurrent = module?.taskInstanceSettings?.maxConcurrentInstancesPerSubject ?? 1
    form.instanceDefaultTtlHours = (module?.taskInstanceSettings?.defaultTtlSeconds ?? 3600) / 3600
    form.instanceMaxTtlHours = (module?.taskInstanceSettings?.maxTtlSeconds ?? 14400) / 3600
    form.instanceResetEnabled = module?.taskInstanceSettings?.resetEnabled ?? true
    form.instanceExtensionEnabled = module?.taskInstanceSettings?.extension?.enabled ?? true
    form.instanceExtensionMinutes = (module?.taskInstanceSettings?.extension?.seconds ?? 1800) / 60
    form.instanceExtensionMaxCount = module?.taskInstanceSettings?.extension?.maxCount ?? 3
    form.startsAt = module?.startsAt ? formatDateTimeLocal(new Date(module.startsAt)) : ''
    form.endsAt = module?.endsAt ? formatDateTimeLocal(new Date(module.endsAt)) : ''
    problems.value = {}
    error.value = null
    markClean()
  }

  function toggleAudience(uuid: string) {
    form.audienceUuids = form.audienceUuids.includes(uuid)
      ? form.audienceUuids.filter((value) => value !== uuid)
      : [...form.audienceUuids, uuid]
  }

  function validateSettings(): string | undefined {
    if (form.audienceMode === 'SELECTED' && form.audienceUuids.length === 0) {
      return 'Choose at least one audience, or select Everyone with board access.'
    }
    if (isLegacyMixed.value && !form.legacyTaskType) {
      return 'Choose one task type to resolve this legacy mixed module.'
    }
    if (isInstance.value) {
      if (
        !Number.isInteger(form.instanceMaxConcurrent) ||
        form.instanceMaxConcurrent < 1 ||
        form.instanceMaxConcurrent > 100
      ) {
        return 'Max concurrent per participant must be a whole number between 1 and 100.'
      }
      if (form.instanceMaxTtlHours < form.instanceDefaultTtlHours) {
        return 'Maximum TTL must be at least the default TTL.'
      }
      if (form.instanceDefaultTtlHours < 1 / 60 || form.instanceMaxTtlHours > 168) {
        return 'Instance TTL must be between 1 minute and 168 hours.'
      }
      if (form.instanceExtensionMinutes < 1 || form.instanceExtensionMinutes > 1440) {
        return 'One extension step must be between 1 minute and 24 hours.'
      }
      if (
        !Number.isInteger(form.instanceExtensionMaxCount) ||
        form.instanceExtensionMaxCount < 0 ||
        form.instanceExtensionMaxCount > 100
      ) {
        return 'Extensions per participant must be a whole number between 0 and 100.'
      }
    }
    return undefined
  }

  /** Moves focus to the field that owns the first rejected value. */
  function focusFirstInvalid() {
    void nextTick(() => {
      const id = problems.value.name ? 'module-name' : problems.value.order ? 'module-order' : undefined
      if (id) document.getElementById(id)?.focus()
    })
  }

  function allowedTaskTypes(): TaskType[] {    if (isExtension.value) {
      // Preserve exactly what the installed provider declared. Changing it would
      // be a format change, which is not offered here.
      const existing = context.module()?.allowedTaskTypes ?? []
      return existing.length > 0 ? [...existing] : ['EXTENSION']
    }
    if (isLegacyMixed.value) {
      return form.legacyTaskType ? [form.legacyTaskType] : (context.module()?.allowedTaskTypes ?? [])
    }
    return selectedFormat.value.allowed
  }

  /**
   * Validates and writes the module. Returns the saved module, or null when a
   * client-side check failed or the server rejected the write (the failure is
   * kept in `error`/`problems`, and nothing is discarded).
   */
  async function submit(): Promise<AdminModule | null> {
    error.value = null
    const module = context.module()
    const window = parseDateWindow(form.startsAt, form.endsAt)
    problems.value = {
      name: validateModuleName(form.name.trim()),
      description: validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
      window: window.problem ?? validateSettings(),
      order: Number.isInteger(form.order) && form.order >= 0 ? undefined : 'Order must be a non-negative whole number.',
    }
    if (Object.values(problems.value).some(Boolean)) {
      focusFirstInvalid()
      return null
    }

    const submittedRevision = JSON.stringify(snapshot())
    pending.value = true
    try {
      const taskInstanceSettings = isInstance.value || module?.taskInstanceSettings
        ? {
            maxConcurrentInstancesPerSubject: form.instanceMaxConcurrent,
            defaultTtlSeconds: Math.round(form.instanceDefaultTtlHours * 3600),
            maxTtlSeconds: Math.round(form.instanceMaxTtlHours * 3600),
            resetEnabled: form.instanceResetEnabled,
            extension: {
              enabled: form.instanceExtensionEnabled,
              seconds: Math.round(form.instanceExtensionMinutes * 60),
              maxCount: form.instanceExtensionMaxCount,
            },
          }
        : null
      const body = {
        name: form.name.trim(),
        description: form.description,
        allowedTaskTypes: allowedTaskTypes(),
        audienceUuids: form.audienceMode === 'SELECTED' ? form.audienceUuids : [],
        enabled: form.enabled,
        order: form.order,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        taskInstanceSettings,
      }
      const saved = module
        ? await boardsApi.updateModule(context.boardUuid(), module.uuid, body)
        : await boardsApi.createModule(context.boardUuid(), {
            ...body,
            type: selectedFormat.value.type,
          })
      baseline.value = submittedRevision
      return saved
    } catch (caught) {
      if (isApiError(caught)) {
        problems.value = {
          name: caught.fieldIssue('name'),
          window: caught.fieldIssue('allowedTaskTypes') ?? caught.fieldIssue('audienceUuids'),
        }
      }
      error.value = caught
      return null
    } finally {
      pending.value = false
    }
  }

  return {
    // state
    form,
    problems,
    error,
    pending,
    isEdit,
    module,
    // derived
    isLegacyMixed,
    selectedFormat,
    isExtension,
    extensionLabel,
    isInstance,
    descriptionError,
    descriptionMaxCharacters: DESCRIPTION_MAX_CHARACTERS,
    // actions
    reset,
    markClean,
    isDirty,
    snapshot,
    toggleAudience,
    submit,
    focusFirstInvalid,
  }
}
