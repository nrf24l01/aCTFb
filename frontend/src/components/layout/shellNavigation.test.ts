import { describe, expect, it } from 'vitest'
import { buildShellNavigation, isShellEntryActive } from './shellNavigation'
import type { BoardPermissionsResponse } from '@/shared/types/api'

const scoped: BoardPermissionsResponse = {
  boardUuid: 'board-a', roles: [], permissions: [],
  modules: [{ moduleUuid: 'module-a', roles: ['board_editor'], permissions: ['module.tasks.manage', 'module.submissions.read'] }],
}

describe('capability-driven shell navigation', () => {
  it('gives global administration real destinations instead of a generic card hub', () => {
    const nav = buildShellNavigation({ mode: 'platform', authenticated: true, isAdmin: true })
    expect(nav.map((entry) => entry.label)).toEqual([
      'Boards', 'Users', 'Access groups', 'Integrations', 'Templates', 'Library', 'Instances', 'Plugins', 'Site settings', 'Participant view',
    ])
    expect(buildShellNavigation({ mode: 'platform', authenticated: true, isAdmin: false }).some((entry) => entry.to.startsWith('/admin'))).toBe(false)
  })

  it('lets a scoped module editor open content and assigned reviews, not board-wide settings or access', () => {
    const nav = buildShellNavigation({ mode: 'studio', authenticated: true, isAdmin: false, boardUuid: 'board-a', permissions: scoped })
    expect(nav.map((entry) => entry.label)).toEqual(['Content', 'Reviews', 'Boards'])
    expect(nav.some((entry) => entry.label === 'Settings' || entry.label === 'Registration')).toBe(false)
  })

  it('never applies another board permission response or anonymous roles', () => {
    const nav = buildShellNavigation({ mode: 'studio', authenticated: true, isAdmin: false, boardUuid: 'board-b', permissions: scoped })
    expect(nav.map((entry) => entry.label)).toEqual(['Boards'])
    expect(buildShellNavigation({ mode: 'platform', authenticated: false, isAdmin: true }).some((entry) => entry.to.startsWith('/admin'))).toBe(false)
  })

  it('marks only one studio section active and treats task editing as content', () => {
    const content = { label: 'Content', to: '/admin/boards/b?section=content', matches: ['/admin/boards/b'], section: 'content' }
    const reviews = { ...content, section: 'reviews' }
    expect(isShellEntryActive(content, '/admin/boards/b', undefined)).toBe(true)
    expect(isShellEntryActive(reviews, '/admin/boards/b', undefined)).toBe(false)
    expect(isShellEntryActive(content, '/admin/boards/b/modules/m/tasks/t/edit', 'reviews')).toBe(true)
    expect(isShellEntryActive(content, '/admin/boards/b/modules/m/edit', undefined)).toBe(true)
    expect(isShellEntryActive({ ...content, to: '/admin/boards/b/settings', section: 'settings' }, '/admin/boards/b/settings', undefined)).toBe(true)
    expect(isShellEntryActive({ ...content, to: '/admin/boards/b?section=settings', section: 'settings' }, '/admin/boards/b/settings', undefined)).toBe(false)
  })

  it('does not highlight platform administration alongside a Studio destination', () => {
    const nav = buildShellNavigation({
      mode: 'studio', authenticated: true, isAdmin: true,
      boardUuid: 'board-a', permissions: { ...scoped, permissions: ['board.publish'] },
    })
    const platform = nav.find((entry) => entry.label === 'Platform administration')!
    expect(isShellEntryActive(platform, '/admin/boards/board-a', 'content')).toBe(false)
    expect(isShellEntryActive(platform, '/admin/boards', undefined)).toBe(true)
    expect(nav.find((entry) => entry.label === 'Lifecycle')?.to).toBe('/admin/boards/board-a?section=settings')
    // The Studio page owns its single "View as participant" entry.
    expect(nav.some((entry) => entry.to === '/boards/board-a')).toBe(false)
  })
})

describe('localized shell navigation', () => {
  it('follows the active locale without rebuilding the capability model', async () => {
    const { setLocale } = await import('@/shared/i18n')
    const context = { mode: 'platform' as const, authenticated: true, isAdmin: true }
    try {
      setLocale('ru')
      const russian = buildShellNavigation(context)
      expect(russian.map((entry) => entry.label)).toEqual([
        'Доски', 'Пользователи', 'Группы доступа', 'Интеграции', 'Шаблоны', 'Библиотека',
        'Инстансы', 'Плагины', 'Настройки площадки', 'Режим участника',
      ])
      expect(russian.map((entry) => entry.to)).toEqual(
        buildShellNavigation(context, () => 'x').map((entry) => entry.to),
      )
    } finally {
      setLocale('en')
    }
    expect(buildShellNavigation(context).map((entry) => entry.label)).toEqual([
      'Boards', 'Users', 'Access groups', 'Integrations', 'Templates', 'Library',
      'Instances', 'Plugins', 'Site settings', 'Participant view',
    ])
  })
})
