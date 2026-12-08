import type {
  DeploymentTemplateAllowlistCreateRequest,
  DeploymentTemplateVersion,
} from '@/shared/types/api'

export interface AllowlistFormState {
  version: string
  kind: 'VM' | 'CONTAINER'
  integration: string
  board: string
  module: string
}

export type AllowlistPayloadResult =
  | { ok: true; body: DeploymentTemplateAllowlistCreateRequest }
  | { ok: false; message: string }

/**
 * Allowlists bind an exact published version to one exact integration target.
 * Empty optional fields are omitted; a module never widens the board scope.
 */
export function buildAllowlistRequest(
  form: AllowlistFormState,
  versions: DeploymentTemplateVersion[],
): AllowlistPayloadResult {
  const version = versions.find((item) => item.uuid === form.version)
  if (!version) return { ok: false, message: 'Choose a published version.' }
  if (!form.integration) return { ok: false, message: 'Choose an integration target.' }
  if (!form.board.trim()) return { ok: false, message: 'Enter the board UUID this allowlist applies to.' }
  if (form.module.trim() && !form.board.trim()) {
    return { ok: false, message: 'A module UUID requires a board UUID.' }
  }
  return {
    ok: true,
    body: {
      templateVersionUuid: version.uuid,
      boardUuid: form.board.trim(),
      ...(form.module.trim() ? { moduleUuid: form.module.trim() } : {}),
      targets: [{ kind: form.kind, integrationUuid: form.integration }],
    },
  }
}
