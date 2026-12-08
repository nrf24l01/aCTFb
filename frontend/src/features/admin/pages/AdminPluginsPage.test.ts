import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminPluginsPage from '@/features/admin/pages/AdminPluginsPage.vue'
import { ApiError } from '@/shared/api/errors'
import type { PermissionGrant, Plugin, PluginEventDelivery, PluginValidation } from '@/shared/types/api'

const list = vi.fn()
const get = vi.fn()
const validate = vi.fn()
const install = vi.fn()
const enable = vi.fn()
const disable = vi.fn()
const upgrade = vi.fn()
const remove = vi.fn()
const logs = vi.fn()
const eventDeliveries = vi.fn()
const replayEvent = vi.fn()
const listGrants = vi.fn()
const createGrant = vi.fn()
const revokeGrant = vi.fn()
const searchUsers = vi.fn()

vi.mock('@/features/plugins/api', () => ({
  pluginsApi: {
    list: (...args: unknown[]) => list(...args),
    get: (...args: unknown[]) => get(...args),
    validate: (...args: unknown[]) => validate(...args),
    install: (...args: unknown[]) => install(...args),
    enable: (...args: unknown[]) => enable(...args),
    disable: (...args: unknown[]) => disable(...args),
    upgrade: (...args: unknown[]) => upgrade(...args),
    remove: (...args: unknown[]) => remove(...args),
    logs: (...args: unknown[]) => logs(...args),
    eventDeliveries: (...args: unknown[]) => eventDeliveries(...args),
    replayEvent: (...args: unknown[]) => replayEvent(...args),
    listGrants: (...args: unknown[]) => listGrants(...args),
    createGrant: (...args: unknown[]) => createGrant(...args),
    revokeGrant: (...args: unknown[]) => revokeGrant(...args),
  },
}))

vi.mock('@/features/access/api', () => ({
  accessApi: { searchUsers: (...args: unknown[]) => searchUsers(...args) },
}))

vi.mock('@/features/access/components/UserPicker.vue', () => ({
  default: {
    props: ['search', 'exclude', 'placeholder', 'label'],
    emits: ['select'],
    template:
      '<button type="button" data-slot="user-picker" @click="$emit(\'select\', { uuid: \'11111111-1111-4111-8111-111111111111\', username: \'ada\', email: \'ada@example.test\' })">Pick directory user</button>',
  },
}))

const routeState = vi.hoisted(() => ({ params: {} as Record<string, string | undefined> }))
const replace = vi.fn()
vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace }),
}))

const roles = { value: ['admin'] }
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: roles.value } } }),
}))

const plugin: Plugin = {
  id: 'hello',
  name: 'Hello addon',
  version: '1.0.0',
  apiVersion: 'v1',
  status: 'disabled',
  health: { status: 'healthy', message: '', checkedAt: '2026-12-07T08:00:00Z' },
  author: 'ops',
  capabilities: ['http.request'],
  permissions: [{ id: 'hello.read', scope: 'board' }],
  routes: [{ method: 'GET', path: '/hello', permission: 'hello.read', scope: 'board' }],
  frontendMode: 'iframe',
}

const grant: PermissionGrant = {
  uuid: 'gr1',
  userUuid: '11111111-1111-4111-8111-111111111111',
  permission: 'hello.read',
  grantedByUuid: 'admin',
  createdAt: '2026-12-07T08:30:00Z',
}

const delivery: PluginEventDelivery = {
  eventId: 'evt1',
  status: 'failed',
  attempts: 2,
  lastError: 'connection reset',
}

const validation: PluginValidation = {
  valid: true,
  findings: [],
  id: 'hello',
  name: 'Hello addon',
  version: '1.0.0',
  apiVersion: 'v1',
  capabilities: ['http.request'],
  permissions: [{ id: 'hello.read', scope: 'board' }],
  frontendMode: 'trusted-js',
  dependencies: [],
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

async function setDialogInput(value: string) {
  const input = document.querySelector('[role="dialog"] input') as HTMLInputElement | null
  if (!input) throw new Error('dialog input not found')
  await new DOMWrapper(input).setValue(value)
}

function clickExactButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label,
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

function toggleTrustedJs() {
  const label = Array.from(document.querySelectorAll('[role="dialog"] label')).find((item) =>
    item.textContent?.includes('trusted-js'),
  )
  const checkbox = label?.querySelector('[role="checkbox"]')
  if (!checkbox) throw new Error('trusted-js checkbox not found')
  checkbox.dispatchEvent(new Event('click', { bubbles: true }))
}

function apiError(status: number, code: string, message: string): ApiError {
  return new ApiError(status, {
    code,
    message,
    path: '/api/v2/admin/plugins',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-plugins',
  })
}

async function mountPage() {
  const wrapper = mount(AdminPluginsPage, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  routeState.params = {}
  list.mockReset().mockResolvedValue({ items: [plugin], limit: 100, offset: 0, total: 1 })
  get.mockReset().mockResolvedValue(plugin)
  validate.mockReset().mockResolvedValue(validation)
  install.mockReset().mockResolvedValue(plugin)
  enable.mockReset().mockResolvedValue({ ...plugin, status: 'enabled' })
  disable.mockReset().mockResolvedValue(plugin)
  upgrade.mockReset().mockResolvedValue(plugin)
  remove.mockReset().mockResolvedValue(undefined)
  logs.mockReset().mockResolvedValue({ lines: ['plugin booted'] })
  eventDeliveries.mockReset().mockResolvedValue({ items: [delivery], limit: 100, offset: 0, total: 1 })
  replayEvent.mockReset().mockResolvedValue(undefined)
  listGrants.mockReset().mockResolvedValue({ items: [grant], limit: 100, offset: 0, total: 1 })
  createGrant.mockReset().mockResolvedValue(grant)
  revokeGrant.mockReset().mockResolvedValue(undefined)
  searchUsers.mockReset().mockResolvedValue({ items: [], limit: 20, offset: 0, total: 0 })
  replace.mockReset()
  roles.value = ['admin']
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminPluginsPage list and detail', () => {
  it('keeps a compact list with real declared access and no universal Refresh', async () => {
    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain('Hello addon')
    expect(text).toContain('1 capability(ies) · 1 permission(s)')
    expect(text).toContain('Disabled')
    expect(text).not.toContain('Refresh')
    expect(wrapper.find('[data-slot="table-container"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('opens a plugin from the deep link and loads its real receipts and grants', async () => {
    routeState.params = { pluginId: 'hello' }
    const wrapper = await mountPage()

    expect(get).toHaveBeenCalledWith('hello')
    expect(logs).toHaveBeenCalledWith('hello')
    expect(eventDeliveries).toHaveBeenCalledWith('hello', 100, 0)
    expect(listGrants).toHaveBeenCalledWith('hello', 100, 0)
    expect(document.body.textContent).toContain('plugin booted')
    expect(document.body.textContent).toContain('connection reset')
    expect(document.body.textContent).toContain('hello.read')
    expect(replace).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('navigates to the plugin route when Manage selects a row', async () => {
    const wrapper = await mountPage()
    clickButton('Manage Hello addon')
    await flushPromises()

    expect(replace).toHaveBeenCalledWith({ name: 'admin-plugin-detail', params: { pluginId: 'hello' } })
    expect(document.body.textContent).toContain('Declared routes')
    wrapper.unmount()
  })

  it('enables a disabled plugin through the real lifecycle action', async () => {
    const wrapper = await mountPage()
    clickButton('Manage Hello addon')
    await flushPromises()
    clickButton('Enable')
    await flushPromises()

    expect(enable).toHaveBeenCalledWith('hello')
    wrapper.unmount()
  })

  it('replays a failed delivery and revokes a grant only after confirmation', async () => {
    const wrapper = await mountPage()
    clickButton('Manage Hello addon')
    await flushPromises()

    clickButton('Replay')
    await flushPromises()
    expect(replayEvent).toHaveBeenCalledWith('hello', 'evt1')

    clickButton('Revoke…')
    await flushPromises()
    expect(document.body.textContent).toContain('Revoke permission grant')
    expect(revokeGrant).not.toHaveBeenCalled()
    clickButton('Revoke grant')
    await flushPromises()
    expect(revokeGrant).toHaveBeenCalledWith('hello', 'gr1')
    wrapper.unmount()
  })

  it('keeps upgrade and removal behind the contextual action dialog', async () => {
    const wrapper = await mountPage()
    clickButton('Manage Hello addon')
    await flushPromises()

    clickButton('More actions for Hello addon')
    await flushPromises()
    expect(document.body.textContent).toContain('Upgrade plugin…')
    expect(document.body.textContent).toContain('Remove plugin…')
    expect(remove).not.toHaveBeenCalled()

    clickButton('Remove plugin…')
    await flushPromises()
    expect(document.body.textContent).toContain('This cannot be undone from the UI.')
    clickExactButton('Remove plugin')
    await flushPromises()
    expect(remove).toHaveBeenCalledWith('hello')
    wrapper.unmount()
  })
})

describe('AdminPluginsPage install flow', () => {
  it('validates the exact path, requires trusted-js approval and installs disabled', async () => {
    const wrapper = await mountPage()
    clickButton('Install package')
    await flushPromises()

    await setDialogInput('hello')
    clickButton('Validate')
    await flushPromises()
    expect(validate).toHaveBeenCalledWith('hello')
    expect(document.body.textContent).toContain('Validation: valid')
    expect(document.body.textContent).toContain('hello.read')

    clickButton('Install without enabling')
    await flushPromises()
    expect(install).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Approve the trusted-js risk explicitly')

    toggleTrustedJs()
    await flushPromises()
    clickButton('Install without enabling')
    await flushPromises()
    expect(install).toHaveBeenCalledWith({
      packagePath: 'hello',
      approveCapabilities: ['http.request'],
      approvePermissions: ['hello.read'],
      approveTrustedJS: true,
    })
    expect(list).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('blocks install when the path changed after validation', async () => {
    const wrapper = await mountPage()
    clickButton('Install package')
    await flushPromises()
    await setDialogInput('hello')
    clickButton('Validate')
    await flushPromises()
    await setDialogInput('other-package')
    toggleTrustedJs()
    await flushPromises()

    clickButton('Install without enabling')
    await flushPromises()
    expect(install).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('The package path changed after validation')
    wrapper.unmount()
  })

  it('blocks install when the backend returns no approval metadata', async () => {
    validate.mockResolvedValue({ valid: true, findings: [], id: undefined })
    const wrapper = await mountPage()
    clickButton('Install package')
    await flushPromises()
    await setDialogInput('hello')
    clickButton('Validate')
    await flushPromises()

    expect(document.body.textContent).toContain('backend returned no manifest approval metadata')
    expect(document.body.textContent).not.toContain('Install without enabling')
    wrapper.unmount()
  })
})

describe('AdminPluginsPage grants and failure states', () => {
  it('requires a directory user and a declared permission before granting', async () => {
    const wrapper = await mountPage()
    clickButton('Manage Hello addon')
    await flushPromises()

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).toContain('Choose a user from the directory search.')

    clickButton('Pick directory user')
    await flushPromises()
    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).toContain('Choose a declared plugin permission.')
    expect(createGrant).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('separates disabled, forbidden and non-admin states and hides install', async () => {
    list.mockRejectedValue(apiError(503, 'FEATURE_DISABLED', 'Plugins are disabled'))
    let wrapper = await mountPage()
    expect(wrapper.text()).toContain('Plugin management is disabled')
    expect(wrapper.text()).not.toContain('Install package')
    wrapper.unmount()

    list.mockReset().mockRejectedValue(apiError(403, 'FORBIDDEN', 'Access denied'))
    wrapper = await mountPage()
    expect(wrapper.text()).toContain('Not permitted to manage plugins')
    expect(wrapper.text()).toContain('trace-plugins')
    wrapper.unmount()

    list.mockReset().mockResolvedValue({ items: [plugin], limit: 100, offset: 0, total: 1 })
    roles.value = ['user']
    wrapper = await mountPage()
    expect(list).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Administrator access required')
    wrapper.unmount()
  })
})
