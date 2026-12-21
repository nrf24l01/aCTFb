import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminIntegrationsPage from '@/features/admin/pages/AdminIntegrationsPage.vue'
import { ApiError } from '@/shared/api/errors'
import type { IntegrationSummary } from '@/shared/types/api'

const list = vi.fn()
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()
const test = vi.fn()

vi.mock('@/features/integrations/api', () => ({
  integrationsApi: {
    list: (...args: unknown[]) => list(...args),
    create: (...args: unknown[]) => create(...args),
    update: (...args: unknown[]) => update(...args),
    remove: (...args: unknown[]) => remove(...args),
    test: (...args: unknown[]) => test(...args),
  },
}))

const roles = { value: ['admin'] }
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: roles.value } } }),
}))

const compute: IntegrationSummary = {
  uuid: 'i1',
  type: 'CONTAINER',
  kind: 'CONTAINER',
  driver: 'docker',
  name: 'Lab Docker',
  baseUrl: 'https://docker.example.test',
  status: 'CONNECTED',
  credentialsConfigured: true,
}

const git: IntegrationSummary = {
  uuid: 'i2',
  type: 'GITHUB',
  kind: null,
  driver: null,
  name: 'Course Git',
  baseUrl: 'https://github.example.test',
  status: 'UNKNOWN',
  credentialsConfigured: false,
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

async function setInput(id: string, value: string) {
  const input = document.getElementById(id)
  if (!input) throw new Error(`input ${id} not found`)
  await new DOMWrapper(input).setValue(value)
}

function dialogForm(): HTMLFormElement {
  const form = document.querySelector('[role="dialog"] form')
  if (!form) throw new Error('dialog form not found')
  return form as HTMLFormElement
}

async function mountPage() {
  const wrapper = mount(AdminIntegrationsPage, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

function apiError(status: number, code: string, message: string): ApiError {
  return new ApiError(status, {
    code,
    message,
    path: '/api/v2/admin/integrations',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-integrations',
  })
}

beforeEach(() => {
  list.mockReset().mockResolvedValue({ items: [compute, git], limit: 100, offset: 0, total: 2 })
  create.mockReset().mockResolvedValue(compute)
  update.mockReset().mockResolvedValue(compute)
  remove.mockReset().mockResolvedValue(undefined)
  test.mockReset().mockResolvedValue({ ok: true })
  roles.value = ['admin']
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminIntegrationsPage operator list', () => {
  it('keeps kind and driver separate, hides credentials and never invents a test result', async () => {
    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain('Lab Docker')
    expect(text).toContain('kind CONTAINER')
    expect(text).toContain('driver docker')
    expect(text).toContain('Configured (hidden)')
    expect(text).toContain('None')
    expect(text).toContain('Not tested from this session')
    expect(text).not.toContain('Refresh')
    wrapper.unmount()
  })

  it('creates a Git integration with the real write-only credentials payload', async () => {
    const wrapper = await mountPage()
    clickButton('New integration')
    await flushPromises()

    await setInput('integration-name', 'New Git')
    await setInput('integration-base-url', 'https://git.example.test')
    await setInput('integration-credentials', 'token=secret-value')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(create).toHaveBeenCalledTimes(1)
    const body = create.mock.calls[0][0] as Record<string, unknown>
    expect(body).toMatchObject({
      type: 'GITHUB',
      kind: null,
      driver: null,
      name: 'New Git',
      baseUrl: 'https://git.example.test',
      credentials: { token: 'secret-value' },
      settings: {},
    })
    expect(body).not.toHaveProperty('instancePublicationPolicy')
    expect(document.getElementById('integration-credentials')).toBeNull()
    wrapper.unmount()
  })

  it('edits an existing integration without echoing or resending the secret', async () => {
    const wrapper = await mountPage()
    clickButton('Edit')
    await flushPromises()

    const credentials = document.getElementById('integration-credentials') as HTMLInputElement
    expect(credentials.value).toBe('')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    const [uuid, patch] = update.mock.calls[0] as [string, Record<string, unknown>]
    expect(uuid).toBe('i1')
    expect(patch).toMatchObject({ kind: 'CONTAINER', driver: 'docker', name: 'Lab Docker' })
    expect(patch).not.toHaveProperty('type')
    expect(patch).not.toHaveProperty('credentials')
    // The stored settings and publication policy are not returned by the API, so
    // an untouched edit must not send blank replacements for them.
    expect(patch).not.toHaveProperty('settings')
    expect(patch).not.toHaveProperty('instancePublicationPolicy')
    wrapper.unmount()
  })

  it('sends settings and the publication policy only when the operator changed them', async () => {
    const wrapper = await mountPage()
    clickButton('Edit')
    await flushPromises()

    await setInput('integration-settings', '{"webhookBaseUrl":"https://hook.example.test"}')
    await setInput('integration-public-host', '203.0.113.10')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    const [, patch] = update.mock.calls[0] as [string, Record<string, unknown>]
    expect(patch.settings).toEqual({ webhookBaseUrl: 'https://hook.example.test' })
    expect(patch.instancePublicationPolicy).toEqual({ publicTcpHost: '203.0.113.10', forceHttps: true })
    wrapper.unmount()
  })

  it('clears a typed secret when the dialog is cancelled', async () => {
    const wrapper = await mountPage()
    clickButton('New integration')
    await flushPromises()
    await setInput('integration-credentials', 'token=typed-but-not-saved')
    clickButton('Cancel')
    await flushPromises()

    clickButton('New integration')
    await flushPromises()
    const credentials = document.getElementById('integration-credentials') as HTMLInputElement
    expect(credentials.value).toBe('')
    wrapper.unmount()
  })

  it('reports malformed credential lines instead of failing silently', async () => {
    const wrapper = await mountPage()
    clickButton('New integration')
    await flushPromises()
    await setInput('integration-name', 'Broken')
    await setInput('integration-credentials', 'not-a-pair')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(create).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Credentials must be one key=value per line.')
    wrapper.unmount()
  })

  it('clears a provider test result after the integration changes', async () => {
    test.mockResolvedValue({ ok: true })
    const wrapper = await mountPage()
    clickButton('More actions for Lab Docker')
    await flushPromises()
    clickButton('Test connection')
    await flushPromises()
    expect(wrapper.text()).toContain('Test: OK')

    clickButton('Edit')
    await flushPromises()
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()
    expect(wrapper.text()).toContain('Not tested from this session')
    expect(wrapper.text()).not.toContain('Test: OK')
    wrapper.unmount()
  })

  it('shows a real failed provider test and its trace reference', async () => {
    test.mockResolvedValue({ ok: false, message: 'TLS handshake failed' })
    const wrapper = await mountPage()
    clickButton('More actions for Lab Docker')
    await flushPromises()
    clickButton('Test connection')
    await flushPromises()

    expect(test).toHaveBeenCalledWith('i1')
    expect(wrapper.text()).toContain('Test: Failed')
    expect(wrapper.text()).toContain('TLS handshake failed')

    test.mockRejectedValue(apiError(502, 'PROVIDER_ERROR', 'Provider unreachable'))
    clickButton('More actions for Course Git')
    await flushPromises()
    clickButton('Test connection')
    await flushPromises()
    expect(wrapper.text()).toContain('Test failed: Something went wrong. Try again.')
    expect(wrapper.text()).toContain('trace-integrations')
    wrapper.unmount()
  })
})

describe('AdminIntegrationsPage failure states', () => {
  it('separates explicit disabled, forbidden and unexpected failures', async () => {
    list.mockRejectedValue(apiError(503, 'FEATURE_DISABLED', 'Integrations are disabled'))
    let wrapper = await mountPage()
    expect(wrapper.text()).toContain('Integrations are disabled')
    expect(wrapper.text()).not.toContain('No integrations')
    wrapper.unmount()

    list.mockReset().mockRejectedValue(apiError(403, 'FORBIDDEN', 'Access denied'))
    wrapper = await mountPage()
    expect(wrapper.text()).toContain('Not permitted to manage integrations')
    expect(wrapper.text()).toContain('trace-integrations')
    wrapper.unmount()

    list.mockReset().mockRejectedValue(apiError(404, 'NOT_FOUND', 'Not found'))
    wrapper = await mountPage()
    expect(wrapper.text()).toContain('Could not load integrations')
    expect(wrapper.text()).not.toContain('Integrations are disabled')
    wrapper.unmount()
  })

  it('keeps non-admins out of the integration call', async () => {
    roles.value = ['user']
    const wrapper = await mountPage()
    expect(list).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Administrator access required')
    wrapper.unmount()
  })
})
