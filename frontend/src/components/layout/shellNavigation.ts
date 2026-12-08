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

const link = (label: string, to: string): ShellEntry => ({ label, to, matches: [to] })

/** Navigation is a presentation of known capabilities, never an authorization substitute. */
export function buildShellNavigation(context: NavigationContext): ShellEntry[] {
  if (!context.authenticated) return [
    link('Home', '/'), link('Boards', '/boards'), link('Sign in', '/sign-in'),
  ]
  if (context.mode === 'platform' && context.isAdmin) return [
    link('Boards', '/admin/boards'), link('Users', '/admin/users'),
    link('Access groups', '/admin/access-groups'), link('Integrations', '/admin/integrations'),
    link('Templates', '/admin/templates'), link('Instances', '/admin/instances'),
    link('Plugins', '/admin/plugins'), link('Site settings', '/admin/site'),
    link('Participant view', '/boards'),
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
      label: 'Settings',
      section: 'settings',
      to: `/admin/boards/${board}/settings`,
      matches: [`/admin/boards/${board}/settings`],
    }
    return [
      ...(canModule('module.tasks.manage') || canModule('module.update') || canBoard('module.create')
        ? [section('Content', 'content')] : []),
      ...(canModule('module.submissions.read') ? [section('Reviews', 'reviews')] : []),
      ...(canBoard('board.update') ? [section('Registration', 'access'), settings] : []),
      ...(canBoard('board.publish') || canBoard('board.delete') ? [section('Lifecycle', 'settings')] : []),
      ...(canBoard('board.staff.manage') || canBoard('board.participants.manage') || canBoard('board.audit.read')
        ? [link('Staff & access', `/boards/${board}/staff`)] : []),
      ...(canBoard('board.read') ? [link('Open board', `/boards/${board}`)] : []),
      link('Boards', '/boards'),
      ...(context.isAdmin ? [{ ...link('Platform administration', '/admin/boards'), exact: true }] : []),
    ]
  }
  return [
    link('Boards', '/boards'),
    ...(context.isAdmin ? [link('Administration', '/admin/boards')] : []),
    link('Profile', '/profile'),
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
