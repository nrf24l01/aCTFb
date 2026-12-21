/**
 * One-click permission presets for common agent profiles (spec Decision 6).
 *
 * These permission strings mirror `internal/authorization/catalog.go` verbatim.
 * The full picker catalog is always loaded from `GET /admin/permissions`; only
 * these three named presets are built into the client.
 */
export interface ApiTokenPreset {
  id: string
  label: string
  permissions: readonly string[]
}

const BOARD_OPERATOR_PERMISSIONS = [
  'board.read',
  'board.update',
  'board.publish',
  'board.participants.manage',
  'module.create',
  'module.update',
  'module.delete',
  'module.tasks.manage',
  'module.submissions.read',
  'deployment_templates.use',
  'module.instances.admin',
  'instance.start_own',
  'instance.manage_own',
] as const

export const API_TOKEN_PRESETS: readonly ApiTokenPreset[] = [
  {
    id: 'board-operator',
    label: 'Board operator (agent)',
    permissions: BOARD_OPERATOR_PERMISSIONS,
  },
  {
    id: 'board-creator',
    label: 'Board creator (agent)',
    permissions: [...BOARD_OPERATOR_PERMISSIONS, 'board.create'],
  },
  {
    id: 'read-only',
    label: 'Read-only (agent)',
    permissions: ['board.read', 'module.submissions.read'],
  },
]
