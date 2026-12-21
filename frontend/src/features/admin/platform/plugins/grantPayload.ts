import { translate } from '@/shared/i18n'
import { isUuid } from '@/shared/lib/validate'
import type { PermissionGrantCreateRequest } from '@/shared/types/api'

export interface GrantFormState {
  userUuid: string
  permission: string
  boardUuid: string
  moduleUuid: string
  expiresAt: string
}

export type GrantPayloadResult =
  | { ok: true; body: PermissionGrantCreateRequest }
  | { ok: false; message: string }

/**
 * Build the explicit grant body from the operator form. Scope identifiers stay
 * optional exactly as the API declares them; an empty datetime means "no
 * expiry", not "expire now".
 */
export function buildGrantRequest(form: GrantFormState): GrantPayloadResult {
  if (!isUuid(form.userUuid.trim())) {
    return { ok: false, message: translate('admin.pluginGrants.chooseUser') }
  }
  if (!form.permission) {
    return { ok: false, message: translate('admin.pluginGrants.choosePermission') }
  }
  return {
    ok: true,
    body: {
      userUuid: form.userUuid.trim(),
      permission: form.permission,
      ...(form.boardUuid.trim() ? { boardUuid: form.boardUuid.trim() } : {}),
      ...(form.moduleUuid.trim() ? { moduleUuid: form.moduleUuid.trim() } : {}),
      ...(form.expiresAt ? { expiresAt: new Date(form.expiresAt).toISOString() } : {}),
    },
  }
}
