import { translate } from '@/shared/i18n'
import type { BoardPermissionsResponse, PermissionCode } from '@/shared/types/api'

export interface ShellEntry {
  label: string
  to: string
  matches: string[]
  section?: string
  exact?: boolean
}

interface NavigationContext {
  mode: 'participant' | 'platform' | 'studio'
  authenticated: boolean
  isAdmin: boolean
  boardUuid?: string
  permissions?: BoardPermissionsResponse | null
}

/** Same shape as `useI18n().t`, so a caller can pass the reactive composer. */
type Translate = (key: string, params?: Record<string, unknown>) => string

/**
 * Navigation is a presentation of known capabilities, never an authorization
 * substitute. Labels are translated at call time (never captured at import) so
 * a locale switch retranslates the shell without a remount.
 */
export function buildShellNavigation(
  context: NavigationContext,
  t: Translate = translate,
): ShellEntry[] {
  const link = (label: string, to: string): ShellEntry => ({ label, to, matches: [to] })
  if (!context.authenticated) return [
    link(t('navigation.home'), '/'),
    link(t('navigation.boards'), '/boards'),
    link(t('auth.signIn'), '/sign-in'),
  ]
  if (context.mode === 'platform' && context.isAdmin) return [
    link(t('navigation.boards'), '/admin/boards'),
    link(t('navigation.users'), '/admin/users'),
    link(t('navigation.accessGroups'), '/admin/access-groups'),
    link(t('navigation.integrations'), '/admin/integrations'),
    link(t('navigation.templates'), '/admin/templates'),
    link(t('navigation.library'), '/admin/projects'),
    link(t('navigation.instances'), '/admin/instances'),
    link(t('navigation.plugins'), '/admin/plugins'),
    link(t('navigation.siteSettings'), '/admin/site'),
    link(t('navigation.participantView'), '/boards'),
  ]
  if (context.mode === 'studio' && context.boardUuid) {
    const board = context.boardUuid
    const permissions = context.permissions?.boardUuid === board ? context.permissions : null
    const canBoard = (code: PermissionCode) =>
      Boolean(permissions && (context.isAdmin || permissions.permissions.includes(code)))
    const canModule = (code: PermissionCode) =>
      canBoard(code) || Boolean(permissions?.modules.some((module) => module.permissions.includes(code)))
    const section = (label: string, id: string): ShellEntry => ({
      label,
      section: id,
      to: `/admin/boards/${board}?section=${id}`,
      matches: [`/admin/boards/${board}`],
    })
    // Settings has its own page now; Registration stays a section of the board
    // Studio because its join-code and invite panels need the module context.
    const settings: ShellEntry = {
      label: t('navigation.settings'),
      section: 'settings',
      to: `/admin/boards/${board}/settings`,
      matches: [`/admin/boards/${board}/settings`],
    }
    return [
      ...(canModule('module.tasks.manage') || canModule('module.update') || canBoard('module.create')
        ? [section(t('navigation.content'), 'content')] : []),
      ...(canModule('module.submissions.read') ? [section(t('navigation.reviews'), 'reviews')] : []),
      ...(canBoard('board.update')
        ? [section(t('navigation.registration'), 'access'), settings] : []),
      ...(canBoard('board.publish') || canBoard('board.delete')
        ? [section(t('navigation.lifecycle'), 'settings')] : []),
      ...(canBoard('board.staff.manage') || canBoard('board.participants.manage') || canBoard('board.audit.read')
        ? [link(t('navigation.staffAccess'), `/boards/${board}/staff`)] : []),
      link(t('navigation.boards'), '/boards'),
      ...(context.isAdmin
        ? [{ ...link(t('navigation.admin'), '/admin/boards'), exact: true }] : []),
    ]
  }
  return [
    link(t('navigation.boards'), '/boards'),
    ...(context.isAdmin ? [link(t('navigation.administration'), '/admin/boards')] : []),
    link(t('navigation.profile'), '/profile'),
  ]
}

export function isShellEntryActive(entry: ShellEntry, path: string, section: unknown): boolean {
  if (entry.exact) return entry.matches.includes(path)
  if (entry.section) {
    if (path.endsWith('/settings')) return entry.to === path
    if (path.includes('/modules/')) return entry.section === 'content'
    return entry.matches.includes(path) && entry.section === (typeof section === 'string' ? section : 'content')
  }
  return entry.matches.some((prefix) =>
    prefix === '/' || prefix === '/boards' ? path === prefix : path === prefix || path.startsWith(`${prefix}/`),
  )
}
