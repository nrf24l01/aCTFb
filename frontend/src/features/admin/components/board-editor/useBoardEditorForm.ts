import { computed, nextTick, reactive, ref, watch } from 'vue'
import { boardsApi } from '@/features/boards/api/boards'
import { accessApi } from '@/features/access/api'
import { parseDateWindow, validateBoardName, validateSlug } from '@/features/admin/validation'
import { formatDateTimeLocal } from '@/shared/lib/format'
import { DESCRIPTION_MAX_CHARACTERS, validateDescriptionLength } from '@/shared/lib/text'
import { isApiError } from '@/shared/api/errors'
import type {
  AccessGroup,
  AdminBoard,
  AdminBoardCreateRequest,
  AdminBoardPatchRequest,
  BoardAccessMode,
  ParticipationMode,
  RatingVisibility,
} from '@/shared/types/api'

/**
 * Single source of truth for the board settings form.
 *
 * Both surfaces render it: the `BoardSettingsDialog` (kept for entry-point
 * compatibility) and the dedicated `AdminBoardEditorPage`. The state, the
 * validation and the request builder live here exactly once, so the wire
 * contract cannot drift between them.
 *
 * Invariants preserved from the dialog implementation:
 * - a LEGACY board has no canonical mode, so a metadata-only save never sends
 *   one and cannot silently replace its gates;
 * - replacing a live gate set needs an explicit acknowledgement;
 * - nothing is auto-saved: only an explicit submit writes, and a failure keeps
 *   the whole draft;
 * - access-group membership is never persisted client-side.
 */

export interface BoardEditorContext {
  /** The persisted board when editing, null when creating. */
  board: () => AdminBoard | null
  /** Access-group management is a platform capability, not a board shortcut. */
  canManageAccessGroups?: () => boolean
}

export type BoardEditor = ReturnType<typeof useBoardEditorForm>

export const boardAccessModes: Array<{
  value: Exclude<BoardAccessMode, 'LEGACY'>
  label: string
  description: string
}> = [
  { value: 'PUBLIC', label: 'Public', description: 'Anyone can browse the published board. Sign-in is still required to join, submit and score.' },
  { value: 'AUDIENCE', label: 'Selected audiences', description: 'Only members of the selected access groups can join.' },
  { value: 'INVITE', label: 'Invite code', description: 'Joining requires the board join code. The code is issued and replaced in the Join code panel; replacing it invalidates the old code.' },
]

export function useBoardEditorForm(context: BoardEditorContext) {
  const form = reactive({
    slug: '',
    name: '',
    description: '',
    participationMode: 'INDIVIDUAL' as ParticipationMode,
    accessMode: 'PUBLIC' as BoardAccessMode,
    rating: 'PUBLIC' as RatingVisibility,
    startsAt: '',
    endsAt: '',
    teamMinMembers: 1,
    teamMaxMembers: 4,
    teamAllowSelfCreate: true,
    teamAllowLeaveAfterStart: true,
    accessGroupUuids: [] as string[],
  })
  const accessGroups = ref<AccessGroup[]>([])
  const accessGroupQuery = ref('')
  const accessGroupsLoading = ref(false)
  const accessGroupsError = ref<unknown>(null)
  const problems = ref<Record<string, string | undefined>>({})
  const error = ref<unknown>(null)
  const pending = ref(false)
  const slugTouched = ref(false)
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  /** Dirty-check baseline; replaced on load and after a successful write. */
  const baseline = ref('')

  const initialAccessMode = ref<BoardAccessMode>('PUBLIC')
  const gateChangeConfirmOpen = ref(false)
  const pendingWindow = ref<{ startsAt: string | null; endsAt: string | null } | null>(null)

  const isEdit = computed(() => Boolean(context.board()))
  const canManageAccessGroups = computed(() => Boolean(context.canManageAccessGroups?.()))
  const legacyMode = computed(() => form.accessMode === 'LEGACY')
  const accessModeChanged = computed(() => form.accessMode !== initialAccessMode.value)
  // A legacy board has no canonical mode to send. Saving its name/dates must
  // never send one, or the server would normalize (and replace) its gates.
  const sendsCanonicalMode = computed(() => form.accessMode !== 'LEGACY')
  // Replacing or clearing a live gate set is the one access change that needs an
  // explicit acknowledgement, so a mode click cannot silently drop a group gate.
  // This applies equally to a LEGACY board being converted: the riskier case must
  // not get the weaker guard. A metadata-only save changes no mode, so it never
  // prompts, and a board with no live gate has nothing to drop.
  const gateChangeNeedsConfirm = computed(() => {
    const board = context.board()
    if (!board || !accessModeChanged.value) return false
    if (form.accessMode === 'LEGACY') return false
    return board.accessGroupUuids.length > 0 && form.accessMode !== 'AUDIENCE'
  })
  const showAudience = computed(() => form.accessMode === 'AUDIENCE')
  const showInvite = computed(() => form.accessMode === 'INVITE')
  // One live message, owned by the form and rendered outside the editor, so an
  // over-limit save is never a silent no-op in either editor mode.
  const descriptionError = computed(() =>
    validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
  )

  /** Dirty-check snapshot. Contains no secrets: board settings are public metadata. */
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
   * page finishes loading its board; it is the only initialiser, so both
   * surfaces start from identical values.
   */
  function reset() {
    const board = context.board()
    form.name = board?.name ?? ''
    form.slug = board?.slug ?? ''
    form.description = board?.description ?? ''
    form.participationMode = board?.participationMode ?? 'INDIVIDUAL'
    form.accessMode = board?.accessMode ?? 'PUBLIC'
    initialAccessMode.value = board?.accessMode ?? 'PUBLIC'
    form.rating = board?.rating.visibility ?? 'PUBLIC'
    form.startsAt = board?.startsAt ? formatDateTimeLocal(new Date(board.startsAt)) : ''
    form.endsAt = board?.endsAt ? formatDateTimeLocal(new Date(board.endsAt)) : ''
    form.teamMinMembers = board?.teamSettings?.minMembers ?? 1
    form.teamMaxMembers = board?.teamSettings?.maxMembers ?? 4
    form.teamAllowSelfCreate = board?.teamSettings?.allowSelfCreate ?? true
    form.teamAllowLeaveAfterStart = board?.teamSettings?.allowLeaveAfterStart ?? true
    form.accessGroupUuids = [...(board?.accessGroupUuids ?? [])]
    slugTouched.value = Boolean(board)
    problems.value = {}
    error.value = null
    accessGroupQuery.value = ''
    if (context.canManageAccessGroups?.()) void loadAccessGroups()
    gateChangeConfirmOpen.value = false
    pendingWindow.value = null
    markClean()
  }

  watch(
    () => form.name,
    (name) => {
      if (slugTouched.value) return
      form.slug = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64)
    },
  )

  async function loadAccessGroups() {
    accessGroupsLoading.value = true
    accessGroupsError.value = null
    try {
      accessGroups.value = (await accessApi.listGroups(100, 0, accessGroupQuery.value.trim())).items
    } catch (caught) {
      accessGroupsError.value = caught
    } finally {
      accessGroupsLoading.value = false
    }
  }

  function toggleAccessGroup(uuid: string) {
    form.accessGroupUuids = form.accessGroupUuids.includes(uuid)
      ? form.accessGroupUuids.filter((id) => id !== uuid)
      : [...form.accessGroupUuids, uuid]
  }

  function validateSettings(): string | undefined {
    if (showAudience.value && form.accessGroupUuids.length === 0) {
      return 'Choose at least one access group.'
    }
    if (form.participationMode === 'TEAM') {
      if (form.teamMinMembers < 1 || form.teamMaxMembers > 100 || form.teamMaxMembers < form.teamMinMembers) {
        return 'Team minimum must be 1–100 and maximum must be between minimum and 100.'
      }
    }
    return undefined
  }

  function focusFirstInvalid() {
    void nextTick(() => {
      const id = problems.value.name ? 'board-name' : problems.value.slug ? 'board-slug' : undefined
      if (id) document.getElementById(id)?.focus()
    })
  }

  /**
   * Validates and writes the board. Returns the saved board, or null when a
   * client-side check failed, a gate-change confirmation is pending, or the
   * server rejected the write (the failure is kept in `error`/`problems` and
   * nothing is discarded).
   */
  async function submit(): Promise<AdminBoard | null> {
    error.value = null
    const window = parseDateWindow(form.startsAt, form.endsAt)
    problems.value = {
      slug: validateSlug(form.slug.trim()),
      name: validateBoardName(form.name.trim()),
      description: validateDescriptionLength(form.description, DESCRIPTION_MAX_CHARACTERS),
      window: window.problem ?? validateSettings(),
    }
    if (Object.values(problems.value).some(Boolean)) {
      focusFirstInvalid()
      return null
    }

    if (gateChangeNeedsConfirm.value) {
      pendingWindow.value = window
      gateChangeConfirmOpen.value = true
      return null
    }
    return save(window)
  }

  /** Confirms the pending access change and writes the board. */
  function confirmPendingSave(): Promise<AdminBoard | null> {
    const window = pendingWindow.value
    if (!window) return Promise.resolve(null)
    return save(window)
  }

  async function save(window: { startsAt: string | null; endsAt: string | null }): Promise<AdminBoard | null> {
    const submittedRevision = JSON.stringify(snapshot())
    gateChangeConfirmOpen.value = false
    pendingWindow.value = null
    pending.value = true
    try {
      const board = context.board()
      const teamSettings = form.participationMode === 'TEAM'
        ? {
            minMembers: form.teamMinMembers,
            maxMembers: form.teamMaxMembers,
            allowSelfCreate: form.teamAllowSelfCreate,
            allowLeaveAfterStart: form.teamAllowLeaveAfterStart,
          }
        : null
      // Common fields. Access fields are added only for an explicit mode, so a
      // legacy board can still have its name/dates edited without touching gates.
      const body: AdminBoardPatchRequest = {
        slug: form.slug.trim(),
        name: form.name.trim(),
        description: form.description,
        participationMode: form.participationMode,
        rating: { visibility: form.rating },
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        teamSettings,
      }
      if (sendsCanonicalMode.value) {
        const access = {
          PUBLIC: { visibility: 'PUBLIC' as const, registrationMode: 'OPEN' as const, accessGroupUuids: [] as string[] },
          AUDIENCE: { visibility: 'PRIVATE' as const, registrationMode: 'OPEN' as const, accessGroupUuids: form.accessGroupUuids },
          INVITE: { visibility: 'PRIVATE' as const, registrationMode: 'INVITE_ONLY' as const, accessGroupUuids: [] as string[] },
        }[form.accessMode as 'PUBLIC' | 'AUDIENCE' | 'INVITE']
        body.registrationMode = access.registrationMode
        body.visibility = access.visibility
        body.accessMode = form.accessMode
        body.accessGroupUuids = access.accessGroupUuids
      }
      const saved = board
        ? await boardsApi.updateBoard(board.uuid, body)
        : await boardsApi.createBoard(body as AdminBoardCreateRequest)
      // Only the submitted revision was persisted; typing during the request
      // must retain the dirty guard for the later, unsaved revision.
      baseline.value = submittedRevision
      return saved
    } catch (caught) {
      if (isApiError(caught)) {
        problems.value = {
          slug: caught.fieldIssue('slug'),
          name: caught.fieldIssue('name'),
          window: caught.fieldIssue('accessGroupUuids') ?? caught.fieldIssue('accessMode'),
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
    slugTouched,
    timezone,
    accessGroups,
    accessGroupQuery,
    accessGroupsLoading,
    accessGroupsError,
    // derived
    canManageAccessGroups,
    legacyMode,
    accessModeChanged,
    sendsCanonicalMode,
    gateChangeNeedsConfirm,
    gateChangeConfirmOpen,
    showAudience,
    showInvite,
    descriptionError,
    descriptionMaxCharacters: DESCRIPTION_MAX_CHARACTERS,
    // actions
    reset,
    markClean,
    isDirty,
    snapshot,
    loadAccessGroups,
    toggleAccessGroup,
    submit,
    confirmPendingSave,
    focusFirstInvalid,
  }
}
