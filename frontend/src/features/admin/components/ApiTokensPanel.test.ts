import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ApiTokensPanel from '@/features/admin/components/ApiTokensPanel.vue'
import type { ApiToken, ApiTokenCreated, PermissionCatalogEntry } from '@/shared/types/api'

const listApiTokens = vi.fn()
const createApiToken = vi.fn()
const revokeApiToken = vi.fn()
const listPermissions = vi.fn()

vi.mock('@/features/access/api', () => ({
  accessApi: {
    listApiTokens: (...args: unknown[]) => listApiTokens(...args),
    createApiToken: (...args: unknown[]) => createApiToken(...args),
    revokeApiToken: (...args: unknown[]) => revokeApiToken(...args),
    listPermissions: (...args: unknown[]) => listPermissions(...args),
  },
}))

const userId = 'u1'
const boardUuid = '11111111-1111-4111-8111-111111111111'

const boardOperatorPermissions = [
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
]

const catalog: PermissionCatalogEntry[] = [
  { permission: 'board.create', scopes: ['global'], source: 'core', description: 'Create boards' },
  { permission: 'board.read', scopes: ['board'], source: 'core', description: 'Read a board' },
  { permission: 'board.update', scopes: ['board'], source: 'core', description: 'Update a board' },
  { permission: 'board.publish', scopes: ['board'], source: 'core', description: 'Publish a board' },
  {
    permission: 'board.participants.manage',
    scopes: ['board'],
    source: 'core',
    description: 'Manage board participants',
  },
  { permission: 'module.create', scopes: ['board'], source: 'core', description: 'Create modules' },
  { permission: 'module.update', scopes: ['board', 'module'], source: 'core', description: 'Update modules' },
  { permission: 'module.delete', scopes: ['board', 'module'], source: 'core', description: 'Delete modules' },
  {
    permission: 'module.tasks.manage',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Manage module tasks',
  },
  {
    permission: 'module.submissions.read',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Read module submissions',
  },
  {
    permission: 'deployment_templates.use',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Use deployment templates',
  },
  {
    permission: 'module.instances.admin',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Administer module instances',
  },
  {
    permission: 'instance.start_own',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Start own instance',
  },
  {
    permission: 'instance.manage_own',
    scopes: ['board', 'module'],
    source: 'core',
    description: 'Manage own instance',
  },
  {
    permission: 'plugin.made.up.permission',
    scopes: ['global'],
    source: 'core',
    description: 'Returned only by the catalog endpoint',
  },
]

const activeToken: ApiToken = {
  uuid: 't1',
  name: 'agent',
  prefix: 'actfb_123456',
  grants: [{ permission: 'board.read', boardUuid }],
  createdAt: '2026-12-20T10:00:00Z',
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find((item) =>
    item.textContent?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

function dialogForm(): HTMLFormElement {
  const form = document.querySelector('[role="dialog"] form')
  if (!form) throw new Error('dialog form not found')
  return form as HTMLFormElement
}

function setInput(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement | null
  if (!input) throw new Error(`input ${id} not found`)
  new DOMWrapper(input).setValue(value)
}

function isChecked(checkbox: Element): boolean {
  return checkbox.getAttribute('aria-checked') === 'true' || checkbox.getAttribute('data-state') === 'checked'
}

function checkedPermissions(): string[] {
  return Array.from(document.querySelectorAll('[data-permission]'))
    .filter((row) => {
      const checkbox = row.querySelector('[role="checkbox"]')
      return checkbox ? isChecked(checkbox) : false
    })
    .map((row) => row.getAttribute('data-permission') ?? '')
}

async function mountPanel() {
  const wrapper = mount(ApiTokensPanel, { props: { userId }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  listApiTokens.mockReset().mockResolvedValue({ items: [activeToken] })
  createApiToken.mockReset().mockResolvedValue({
    uuid: 't2',
    name: 'new agent',
    secret: 'actfb_secret_value_once',
    grants: [{ permission: 'board.read', boardUuid }],
    expiresAt: null,
  } satisfies ApiTokenCreated)
  revokeApiToken.mockReset().mockResolvedValue(undefined)
  listPermissions.mockReset().mockResolvedValue({ items: catalog })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ApiTokensPanel', () => {
  it('loads the token list and exposes prefix, status and revoke action', async () => {
    const wrapper = await mountPanel()

    expect(listApiTokens).toHaveBeenCalledWith(userId)
    const text = document.body.textContent ?? ''
    expect(text).toContain('agent')
    expect(text).toContain('actfb_123456')
    expect(text).toContain('Active')
    expect(text).toContain('Revoke')
    wrapper.unmount()
  })

  it('shows the three preset buttons and renders the permission catalog from listPermissions', async () => {
    const wrapper = await mountPanel()
    clickButton('New API token')
    await flushPromises()

    const text = document.body.textContent ?? ''
    expect(text).toContain('Board operator (agent)')
    expect(text).toContain('Board creator (agent)')
    expect(text).toContain('Read-only (agent)')
    expect(listPermissions).toHaveBeenCalledTimes(1)
    expect(text).toContain('plugin.made.up.permission')
    // Hardcoded catalogs are not allowed: presets are the only built-in list.
    expect(text).not.toContain('board.delete')
    wrapper.unmount()
  })

  it('pre-checks exactly the 13 Board operator permissions when the preset is selected', async () => {
    const wrapper = await mountPanel()
    clickButton('New API token')
    await flushPromises()

    clickButton('Board operator (agent)')
    await flushPromises()

    const checked = checkedPermissions()
    expect(checked).toHaveLength(13)
    expect(new Set(checked)).toEqual(new Set(boardOperatorPermissions))
    wrapper.unmount()
  })

  it('submits the checked grants to createApiToken for the selected user', async () => {
    const wrapper = await mountPanel()
    clickButton('New API token')
    await flushPromises()

    setInput('api-token-name', 'new agent')
    setInput('api-token-board-uuid', boardUuid)
    clickButton('Board operator (agent)')
    await flushPromises()
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(createApiToken).toHaveBeenCalledTimes(1)
    const [calledUserId, body] = createApiToken.mock.calls[0] as [
      string,
      { name: string; grants: Array<{ permission: string; boardUuid?: string }> },
    ]
    expect(calledUserId).toBe(userId)
    expect(body.name).toBe('new agent')
    expect(body.grants).toHaveLength(13)
    expect(body.grants.map((grant) => grant.permission).sort()).toEqual([...boardOperatorPermissions].sort())
    for (const grant of body.grants) {
      expect(grant.boardUuid).toBe(boardUuid)
    }
    expect(listApiTokens).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('shows the one-time secret with a copy button and removes it when the dialog closes', async () => {
    const wrapper = await mountPanel()
    clickButton('New API token')
    await flushPromises()

    setInput('api-token-name', 'new agent')
    setInput('api-token-board-uuid', boardUuid)
    clickButton('Read-only (agent)')
    await flushPromises()
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(document.body.textContent).toContain('actfb_secret_value_once')
    const copyButton = Array.from(document.querySelectorAll('button')).find((button) =>
      /copy/i.test(button.textContent ?? ''),
    )
    expect(copyButton).toBeTruthy()

    const doneButton = Array.from(document.querySelectorAll('button')).find((button) =>
      /done/i.test(button.textContent ?? ''),
    )
    expect(doneButton).toBeTruthy()
    doneButton!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(document.body.textContent).not.toContain('actfb_secret_value_once')
    wrapper.unmount()
  })

  it('revokes a token only after confirming in the confirm dialog', async () => {
    const wrapper = await mountPanel()

    clickButton('Revoke')
    await flushPromises()
    expect(revokeApiToken).not.toHaveBeenCalled()
    const confirmDialog = document.querySelector('[role="dialog"]')
    expect(confirmDialog?.textContent ?? '').toContain('Revoke API token')

    clickButton('Revoke token', confirmDialog ?? document)
    await flushPromises()

    expect(revokeApiToken).toHaveBeenCalledWith('t1')
    expect(listApiTokens).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
