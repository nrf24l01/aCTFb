import { computed, reactive, ref, watch } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { instancesApi, type ApprovedInstanceTemplate } from '@/features/instances/api'
import {
  parseAcceptedAnswers,
  validateCategory,
  validatePoints,
  validateTaskTitle,
} from '@/features/admin/validation'
import { buildCreateTaskRequest, buildSubmissionPolicy, buildUpdateTaskRequest } from '@/features/admin/taskPayload'
import {
  fromTemplateParameters,
  hasUnsupportedPolicy,
  initialParameterValues,
  parseParameterPolicy,
  type TemplateParameterField,
} from '@/features/admin/taskParameters'
import { isApiError } from '@/shared/api/errors'
import { translate } from '@/shared/i18n'
import { DESCRIPTION_MAX_CHARACTERS, descriptionPlaceholderWarning, validateDescriptionLength } from '@/shared/lib/text'
import type {
  AdminTask,
  SubmissionMode,
  TaskInstanceConfig,
  TaskInstanceModuleSettings,
  TaskType,
} from '@/shared/types/api'

/**
 * Single source of truth for the task authoring form.
 *
 * The dedicated `AdminTaskEditorPage` renders it. The state, the validation,
 * the accepted-answer parsing and the request builders live here exactly once,
 * so a change to the wire contract cannot drift between admin surfaces.
 *
 * Invariants preserved from the original implementation:
 * - accepted answers are write-only: they are never pre-filled from a task and
 *   an empty field keeps the stored answers;
 * - the FLAG policy stays the backend default (mode/checker only);
 * - the instance template binding is immutable after creation and an edit sends
 *   only the lifetime policy;
 * - nothing is persisted or auto-saved, and secrets are part of the dirty check
 *   without ever leaving memory.
 */

export type SubmissionChoice = 'TEXT' | 'FILES' | 'BOTH' | 'EITHER'

export const choiceToMode: Record<SubmissionChoice, SubmissionMode> = {
  TEXT: 'TEXT',
  FILES: 'FILES',
  BOTH: 'TEXT_AND_FILES',
  EITHER: 'TEXT_OR_FILES',
}

export const modeToChoice: Partial<Record<SubmissionMode, SubmissionChoice>> = {
  TEXT: 'TEXT',
  FILES: 'FILES',
  TEXT_AND_FILES: 'BOTH',
  TEXT_OR_FILES: 'EITHER',
}

// INSTANCE is the legacy representation of manual + runtime; the editor
// offers the normalized answer types only (brief §1 target model).
const nativeTaskTypes: TaskType[] = ['FLAG', 'MANUAL']

export interface TaskEditorContext {
  /** Current board/module. Getters so a route-driven page can change scope. */
  boardUuid: () => string
  moduleUuid: () => string
  /** The persisted task when editing, null when creating. */
  task: () => AdminTask | null
  /** Module policy: which native task formats are allowed here. */
  allowedTaskTypes?: () => TaskType[] | undefined
  /** Persisted module instance policy; never a guessed global default. */
  instanceSettings?: () => TaskInstanceModuleSettings | null | undefined
}

export type TaskEditor = ReturnType<typeof useTaskEditorForm>

export function useTaskEditorForm(context: TaskEditorContext) {
  const replacementConfirmOpen = ref(false)
  let replacementRevision = ''
  /**
   * §1: converting an existing task's answer method (e.g. MANUAL -> FLAG) is a
   * deliberate, confirmed action. Review history and verdicts are preserved;
   * converting back is always available and is the rollback path.
   */
  const conversionConfirmOpen = ref(false)
  let conversionRevision = ''
  const availableTypes = computed(() => {
    const allowed = context.allowedTaskTypes?.()
    const permitted = allowed?.length ? allowed : nativeTaskTypes
    // A legacy module that allows INSTANCE is normalized to allow MANUAL.
    return nativeTaskTypes.filter(
      (type) => permitted.includes(type) || (type === 'MANUAL' && permitted.includes('INSTANCE')),
    )
  })
  const isLegacyChoice = computed(() => availableTypes.value.length > 1)
  const isEdit = computed(() => Boolean(context.task()))
  /**
   * Answer evaluation and runtime provisioning are independent (brief §1).
   * FLAG and MANUAL tasks may require an environment; INSTANCE always does.
   * EXTENSION keeps its dedicated workflow without a runtime.
   */
  const needsInstance = computed(
    () => form.type !== 'EXTENSION' && form.environmentEnabled,
  )
  /** The persisted task in the current context (null when creating). */
  const task = computed(() => context.task())

  const form = reactive({
    title: '',
    category: '',
    description: '',
    points: 100,
    visible: false,
    type: 'FLAG' as TaskType,
    choice: 'TEXT' as SubmissionChoice,
    textRequired: true,
    textMinLength: 1,
    textMaxLength: 1_000_000,
    filesRequired: true,
    filesMinCount: 1,
    filesMaxCount: 5,
    filesMaxSizeMiB: 25,
    filesAllowedContentTypes: 'application/pdf,text/plain',
    acceptedAnswers: '',
    deploymentTemplateUuid: '',
    templateVersion: 1,
    parameters: {} as Record<string, string>,
    secretParameters: {} as Record<string, string>,
    environmentEnabled: false,
    lifetimeMode: 'INHERIT' as 'INHERIT' | 'CUSTOM',
    lifetimeUnit: 'minutes' as 'minutes' | 'hours',
    lifetimeInitial: 30,
    lifetimeMaxTotal: 120,
    extendEnabled: true,
    extendStep: 15,
    extendMaxCount: 6,
  })

  const problems = ref<Record<string, string | undefined>>({})
  const error = ref<unknown>(null)
  const pending = ref(false)
  const active = ref(false)
  /** Dirty-check baseline; replaced on load and after a successful write. */
  const baseline = ref('')

  // One live message, owned by the form and rendered outside the editor, so an
  // over-limit save is never a silent no-op in either editor mode.
  const descriptionError = computed(() =>
    validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
  )
  /** Soft scaffold-copy warning (§2): shown beside the editor, never blocking. */
  const descriptionPlaceholderHint = computed(() =>
    descriptionPlaceholderWarning(form.description),
  )

  const approvedTemplates = ref<ApprovedInstanceTemplate[]>([])
  const templatesLoading = ref(false)
  const templatesError = ref<unknown>(null)
  const parameterFields = ref<TemplateParameterField[]>([])
  // Set when the approved template's allowlist carries a restriction the server
  // does not support yet, so the surface shows an actionable operator error
  // rather than an empty (and misleading) "no parameters" state.
  const unsupportedPolicy = ref(false)
  const templateHasNoParameters = ref(false)

  // The inherited values come from the persisted module policy, never from a
  // guessed global, so the helper text cannot promise a lifetime the server
  // would reject.
  const modulePolicy = computed(() => context.instanceSettings?.() ?? null)
  const moduleDefaultSeconds = computed(() => modulePolicy.value?.defaultTtlSeconds ?? 3600)
  const moduleMaxSeconds = computed(() => modulePolicy.value?.maxTtlSeconds ?? 604800)
  const moduleExtension = computed(
    () => modulePolicy.value?.extension ?? { enabled: true, seconds: 1800, maxCount: 3 },
  )

  /** Converts the visible values when the unit changes so the duration is stable. */
  function setLifetimeUnit(next: 'minutes' | 'hours') {
    if (next === form.lifetimeUnit) return
    const factor = next === 'hours' ? 1 / 60 : 60
    form.lifetimeInitial = Math.round(form.lifetimeInitial * factor * 100) / 100
    form.lifetimeMaxTotal = Math.round(form.lifetimeMaxTotal * factor * 100) / 100
    form.extendStep = Math.round(form.extendStep * factor * 100) / 100
    form.lifetimeUnit = next
  }

  function unitSeconds(): number {
    return form.lifetimeUnit === 'hours' ? 3600 : 60
  }

  function secondsToInput(seconds: number): number {
    return Math.round((seconds / unitSeconds()) * 100) / 100
  }

  function inputToSeconds(value: number): number {
    return Math.round(value * unitSeconds())
  }

  /** Human duration for helper text, e.g. "30 min", "1 h 30 min". */
  function formatDuration(seconds: number): string {
    const safe = Math.max(0, Math.round(seconds))
    const hours = Math.floor(safe / 3600)
    const minutes = Math.round((safe % 3600) / 60)
    if (hours > 0 && minutes > 0) return `${hours} h ${minutes} min`
    if (hours > 0) return `${hours} h`
    return `${minutes} min`
  }

  const inheritedSummary = computed(() =>
    translate('studio.taskEditor.inheritedSummary', {
      initial: formatDuration(moduleDefaultSeconds.value),
      max: formatDuration(moduleMaxSeconds.value),
      extensions: moduleExtension.value.enabled
        ? translate('studio.taskEditor.extensionsOn', {
            step: formatDuration(moduleExtension.value.seconds),
            count: moduleExtension.value.maxCount,
          })
        : translate('studio.taskEditor.extensionsOff'),
    }),
  )

  /** Dirty-check snapshot. Includes secrets; never persisted or logged. */
  function snapshot() {
    return { ...form, parameterFields: parameterFields.value }
  }

  function isDirty(): boolean {
    return JSON.stringify(snapshot()) !== baseline.value
  }

  /**
   * Loads the form from the current context. Called when a dialog opens or a
   * page finishes loading its task/module; it is the only initialiser, so both
   * surfaces start from identical values.
   */
  function reset() {
    replacementConfirmOpen.value = false
    replacementRevision = ''
    const task = context.task()
    active.value = true
    form.title = task?.title ?? ''
    form.category = task?.category ?? ''
    form.description = task?.description ?? ''
    form.points = task?.points ?? 100
    form.visible = task?.visible ?? false
    // Legacy INSTANCE loads as the normalized manual answer with the
    // environment on; saving converts it deliberately (with confirmation).
    const normalizedType = task?.type === 'INSTANCE' ? 'MANUAL' : task?.type
    form.type = normalizedType ?? availableTypes.value[0] ?? 'FLAG'
    form.choice = modeToChoice[task?.submission.mode ?? 'TEXT'] ?? 'TEXT'
    form.textRequired = task?.submission.text?.required ?? true
    form.textMinLength = task?.submission.text?.minLength ?? 1
    form.textMaxLength = task?.submission.text?.maxLength ?? 1_000_000
    form.filesRequired = task?.submission.files?.required ?? true
    form.filesMinCount = task?.submission.files?.minCount ?? 1
    form.filesMaxCount = task?.submission.files?.maxCount ?? 5
    form.filesMaxSizeMiB = Math.max(1, Math.round((task?.submission.files?.maxSizeBytes ?? 25 * 1024 * 1024) / (1024 * 1024)))
    form.filesAllowedContentTypes = task?.submission.files?.allowedContentTypes.join(', ') ?? 'application/pdf,text/plain'
    form.acceptedAnswers = ''
    form.deploymentTemplateUuid = task?.instanceConfig?.deploymentTemplateUuid ?? ''
    form.templateVersion = task?.instanceConfig?.templateVersion ?? 1
    form.environmentEnabled =
      task?.type === 'INSTANCE' ? true : task?.instance?.required ?? false
    form.parameters = {}
    form.secretParameters = {}
    const config = task?.instanceConfig
    const hasOverride =
      config?.ttlSeconds != null || config?.maxTtlSeconds != null || config?.extension != null
    form.lifetimeMode = hasOverride ? 'CUSTOM' : 'INHERIT'
    form.lifetimeUnit = 'minutes'
    form.lifetimeInitial = secondsToInput(config?.ttlSeconds ?? moduleDefaultSeconds.value)
    form.lifetimeMaxTotal = secondsToInput(config?.maxTtlSeconds ?? moduleMaxSeconds.value)
    const extension = config?.extension ?? moduleExtension.value
    form.extendEnabled = extension.enabled
    form.extendStep = secondsToInput(extension.seconds)
    form.extendMaxCount = extension.maxCount
    parameterFields.value = []
    unsupportedPolicy.value = false
    templateHasNoParameters.value = false
    problems.value = {}
    error.value = null
    templatesError.value = null
    if (needsInstance.value && !task) void loadApprovedTemplates()
    markSaved()
  }

  /** Called when the surface is unmounted/closed so the type watcher is inert. */
  function deactivate() {
    active.value = false
  }

  /** Re-baselines the dirty check after a successful server write. */
  function markSaved() {
    baseline.value = JSON.stringify(snapshot())
  }

  watch(
    needsInstance,
    (needed) => {
      if (needed && active.value && !isEdit.value && approvedTemplates.value.length === 0) {
        void loadApprovedTemplates()
      }
    },
  )

  function validatePolicy(): string | undefined {
    if (form.type === 'FLAG') return undefined
    if (form.choice === 'TEXT' || form.choice === 'BOTH' || form.choice === 'EITHER') {
      if (form.textMinLength < 0 || form.textMaxLength < 1 || form.textMaxLength > 1_000_000) {
        return translate('studio.taskEditor.policyTextBounds')
      }
      if (form.textMaxLength < form.textMinLength) return translate('studio.taskEditor.policyTextMax')
    }
    if (form.choice === 'FILES' || form.choice === 'BOTH' || form.choice === 'EITHER') {
      if (form.filesMinCount < 0 || form.filesMaxCount < 1 || form.filesMaxCount < form.filesMinCount) {
        return translate('studio.taskEditor.policyFileCount')
      }
      if (form.filesMaxSizeMiB < 1 || form.filesMaxSizeMiB > 1024) {
        return translate('studio.taskEditor.policyFileSize')
      }
      if (parseContentTypes().length === 0) return translate('studio.taskEditor.policyContentType')
    }
    return undefined
  }

  function parseContentTypes(): string[] {
    return form.filesAllowedContentTypes.split(',').map((value) => value.trim()).filter(Boolean)
  }

  async function loadApprovedTemplates() {
    templatesLoading.value = true
    templatesError.value = null
    try {
      approvedTemplates.value = (
        await instancesApi.listApprovedTemplates(context.boardUuid(), context.moduleUuid())
      ).items
    } catch (caught) {
      approvedTemplates.value = []
      // Deployments with runtime instances disabled do not register the
      // instance routes at all (404). That is an honest empty catalog, not a
      // transport failure: the Runtime tab shows its empty state so authoring
      // stays usable. Real failures (401/403/5xx/network) still surface.
      if (isApiError(caught) && caught.status === 404) {
        templatesError.value = null
      } else {
        templatesError.value = caught
      }
    } finally {
      templatesLoading.value = false
    }
  }

  function selectApprovedTemplate(value: unknown) {
    if (value === null || value === undefined || value === '') return
    const selected = String(value)
    const template = approvedTemplates.value.find(
      (item) => `${item.templateUuid}:${item.version}` === selected,
    )
    if (!template) return
    form.deploymentTemplateUuid = template.templateUuid
    form.templateVersion = template.version
    unsupportedPolicy.value = hasUnsupportedPolicy(template.parametersPolicy)
    // The published manifest projection is the source of truth. The operator
    // allowlist policy is a restriction, never a field schema.
    const declared = template.parameters ?? []
    parameterFields.value = declared.length > 0
      ? fromTemplateParameters(declared)
      : parseParameterPolicy(template.parametersPolicy)
    templateHasNoParameters.value = parameterFields.value.length === 0
    form.parameters = initialParameterValues(parameterFields.value.filter((field) => !field.secret))
    // Secret inputs always start blank: a stored secret is write-only.
    form.secretParameters = {}
  }

  /**
   * The wire contract types every template parameter value as a string. A
   * `type="number"` input is auto-cast to a number by Vue, and a checkbox can
   * yield a boolean, so coerce here instead of sending a value the server rejects
   * as a type error.
   */
  function toStringMap(values: Record<string, string>): Record<string, string> {
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(values)) {
      result[key] = String(value ?? '')
    }
    return result
  }

  function instanceProblem(): string | undefined {
    if (!needsInstance.value) return undefined
    if (!isEdit.value) {
      if (!form.deploymentTemplateUuid) return translate('studio.taskEditor.chooseTemplate')
      if (!Number.isInteger(form.templateVersion) || form.templateVersion < 1) {
        return translate('studio.taskEditor.chooseVersionValid')
      }
      for (const field of parameterFields.value) {
        const value = field.secret ? form.secretParameters[field.key] : form.parameters[field.key]
        if (field.required && !String(value ?? '').trim()) {
          return translate('studio.taskEditor.fieldRequired', { field: field.label })
        }
      }
    }
    if (form.lifetimeMode !== 'CUSTOM') return undefined
    const initial = inputToSeconds(form.lifetimeInitial)
    const maxTotal = inputToSeconds(form.lifetimeMaxTotal)
    const step = inputToSeconds(form.extendStep)
    if (!Number.isFinite(initial) || initial < 60) return translate('studio.taskEditor.lifetimeInitialMin')
    if (!Number.isFinite(maxTotal) || maxTotal < 60) return translate('studio.taskEditor.lifetimeMaxMin')
    if (maxTotal < initial) return translate('studio.taskEditor.lifetimeMaxBelowInitial')
    if (maxTotal > moduleMaxSeconds.value) {
      return translate('studio.taskEditor.lifetimeMaxAboveModule', {
        limit: formatDuration(moduleMaxSeconds.value),
      })
    }
    if (!form.extendEnabled) return undefined
    if (!moduleExtension.value.enabled) {
      return translate('studio.taskEditor.extensionsDisabled')
    }
    if (!Number.isFinite(step) || step < 60 || step > 86400) {
      return translate('studio.taskEditor.extensionStepRange')
    }
    if (!Number.isInteger(form.extendMaxCount) || form.extendMaxCount < 0 || form.extendMaxCount > 100) {
      return translate('studio.taskEditor.extensionCountRange')
    }
    if (form.extendMaxCount > moduleExtension.value.maxCount) {
      return translate('studio.taskEditor.extensionCountAboveModule', {
        count: moduleExtension.value.maxCount,
      })
    }
    return undefined
  }

  /**
   * Lifetime overrides for the wire. Inherit sends explicit nulls so a PATCH
   * really clears the override instead of leaving a stale value behind.
   */
  function lifetimePayload(): Pick<TaskInstanceConfig, 'ttlSeconds' | 'maxTtlSeconds' | 'extension'> {
    if (form.lifetimeMode !== 'CUSTOM') {
      return { ttlSeconds: null, maxTtlSeconds: null, extension: null }
    }
    return {
      ttlSeconds: inputToSeconds(form.lifetimeInitial),
      maxTtlSeconds: inputToSeconds(form.lifetimeMaxTotal),
      extension: {
        enabled: form.extendEnabled,
        seconds: inputToSeconds(form.extendStep),
        maxCount: form.extendMaxCount,
      },
    }
  }

  /**
   * Validates and writes the task. Returns the saved task, or null when a
   * client-side check failed or the server rejected the write (the failure is
   * kept in `error`/`problems`, and nothing is discarded).
   */
  async function submit(replacementConfirmed = false, conversionConfirmed = false): Promise<AdminTask | null> {
    if (pending.value) return null
    error.value = null
    const task = context.task()
    const answers = form.type === 'FLAG'
      ? (form.acceptedAnswers.trim()
          ? parseAcceptedAnswers(form.acceptedAnswers)
          : {
              answers: [],
              problem: task ? undefined : translate('studio.taskEditor.answersRequiredCreate'),
            })
      : { answers: [], problem: undefined }

    problems.value = {
      title: validateTaskTitle(form.title.trim()),
      category: validateCategory(form.category.trim()),
      description: validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
      points: validatePoints(form.points),
      answers: answers.problem,
      policy: validatePolicy(),
      instance: instanceProblem(),
    }
    if (Object.values(problems.value).some(Boolean)) return null

    const submittedRevision = JSON.stringify(snapshot())
    if (task && task.type !== form.type) {
      if (!conversionConfirmed || conversionRevision !== submittedRevision) {
        conversionRevision = submittedRevision
        conversionConfirmOpen.value = true
        return null
      }
    }
    conversionConfirmOpen.value = false
    conversionRevision = ''
    if (task && task.answerConfiguration?.configured !== false && answers.answers.length > 0) {
      if (!replacementConfirmed || replacementRevision !== submittedRevision) {
        replacementRevision = submittedRevision
        replacementConfirmOpen.value = true
        return null
      }
    }
    replacementConfirmOpen.value = false
    replacementRevision = ''
    pending.value = true
    try {
      const policy = buildSubmissionPolicy({
        type: form.type,
        mode: form.type === 'FLAG' ? 'TEXT' : choiceToMode[form.choice],
        textRequired: form.textRequired,
        textMinLength: form.textMinLength,
        textMaxLength: form.textMaxLength,
        filesRequired: form.filesRequired,
        filesMinCount: form.filesMinCount,
        filesMaxCount: form.filesMaxCount,
        filesMaxSizeBytes: form.filesMaxSizeMiB * 1024 * 1024,
        filesAllowedContentTypes: parseContentTypes(),
      })
      const values = {
        title: form.title.trim(),
        category: form.category.trim(),
        description: form.description,
        points: form.points,
        visible: form.visible,
        type: form.type,
        submission: policy,
      }
      // The template binding is immutable after creation, so an edit sends only
      // the lifetime policy and never touches the binding or its parameters.
      const instance: TaskInstanceConfig = needsInstance.value
        ? (task
            ? { enabled: true, ...lifetimePayload() }
            : {
                enabled: true,
                deploymentTemplateUuid: form.deploymentTemplateUuid,
                templateVersion: form.templateVersion,
                ...(Object.keys(form.parameters).length > 0 ? { parameters: toStringMap(form.parameters) } : {}),
                ...(Object.keys(form.secretParameters).length > 0 ? { secretParameters: toStringMap(form.secretParameters) } : {}),
                ...lifetimePayload(),
              })
        : { enabled: false }
      if (task) {
        const saved = await boardsApi.updateTask(
          context.boardUuid(),
          context.moduleUuid(),
          task.uuid,
          buildUpdateTaskRequest(values, answers.answers, instance),
        )
        baseline.value = submittedRevision
        return saved
      }
      const created = await boardsApi.createTask(
        context.boardUuid(),
        context.moduleUuid(),
        buildCreateTaskRequest(values, answers.answers, instance),
      )
      return created
    } catch (caught) {
      if (isApiError(caught)) {
        problems.value = {
          title: caught.fieldIssue('title'),
          category: caught.fieldIssue('category'),
          points: caught.fieldIssue('points'),
          answers: caught.fieldIssue('acceptedAnswers'),
          instance: caught.fieldIssue('instance'),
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
    needsInstance,
    error,
    pending,
    replacementConfirmOpen,
    conversionConfirmOpen,
    isEdit,
    task,
    availableTypes,
    isLegacyChoice,
    descriptionError,
    descriptionPlaceholderHint,
    descriptionMaxCharacters: DESCRIPTION_MAX_CHARACTERS,
    // approved instance templates
    approvedTemplates,
    templatesLoading,
    templatesError,
    parameterFields,
    unsupportedPolicy,
    templateHasNoParameters,
    moduleMaxSeconds,
    moduleExtension,
    inheritedSummary,
    // actions
    reset,
    deactivate,
    markSaved,
    isDirty,
    snapshot,
    submit,
    loadApprovedTemplates,
    selectApprovedTemplate,
    setLifetimeUnit,
    formatDuration,
  }
}
