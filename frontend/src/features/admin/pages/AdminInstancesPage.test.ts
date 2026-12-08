import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminInstancesPage from '@/features/admin/pages/AdminInstancesPage.vue'
import { ApiError } from '@/shared/api/errors'
import type { Instance } from '@/shared/types/api'

const adminList = vi.fn()
const adminGet = vi.fn()
const adminAction = vi.fn()

vi.mock('@/features/instances/api', () => ({
  instancesApi: {
    adminList: (...args: unknown[]) => adminList(...args),
    adminGet: (...args: unknown[]) => adminGet(...args),
    adminAction: (...args: unknown[]) => adminAction(...args),
  },
}))

const roles = { value: ['admin'] }
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: roles.value } } }),
}))

const running: Instance = {
  uuid: '11111111-1111-4111-8111-111111111111',
  boardUuid: '22222222-2222-4222-8222-222222222222',
  moduleUuid: '33333333-3333-4333-8333-333333333333',
  scope: 'TASK',
  owner: { type: 'USER', uuid: '44444444-4444-4444-8444-444444444444', name: 'ada' },
  status: 'RUNNING',
  createdAt: '2026-12-07T08:00:00Z',
  expiresAt: '2026-12-07T10:00:00Z',
  remainingSeconds: 3600,
  nodes: [
    {
      uuid: '55555555-5555-4555-8555-555555555555',
      key: 'app',
      name: 'Application',
      kind: 'CONTAINER',
      status: 'RUNNING',
      endpoints: [
        {
          key: 'web',
          type: 'HTTP',
          host: '10.0.0.5',
          port: 8080,
          exposure: 'PRIVATE',
          url: 'http://10.0.0.5:8080',
        },
      ],
    },
  ],
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

async function mountPage() {
  const wrapper = mount(AdminInstancesPage, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

function apiError(status: number, code: string, message: string): ApiError {
  return new ApiError(status, {
    code,
    message,
    path: '/api/v2/admin/instances',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-instances',
  })
}

beforeEach(() => {
  adminList.mockReset().mockResolvedValue({ items: [running], limit: 100, offset: 0, total: 1 })
  adminGet.mockReset().mockResolvedValue(running)
  adminAction.mockReset().mockResolvedValue(running)
  roles.value = ['admin']
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminInstancesPage inventory', () => {
  it('renders a compact inventory with readable scope and technical identifiers', async () => {
    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain(running.uuid)
    expect(text).toContain('Task')
    expect(text).not.toContain('TASK')
    expect(text).toContain('ada')
    expect(text).toContain('Running')
    expect(text).toContain('1 endpoint(s)')
    expect(wrapper.find('[data-slot="table-container"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('filters through the real admin list parameters', async () => {
    const wrapper = await mountPage()
    const inputs = wrapper.findAll('form input')
    await inputs[0].setValue(' board-1 ')
    await inputs[1].setValue(' module-1 ')
    await inputs[2].setValue(' RUNNING ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(adminList).toHaveBeenLastCalledWith({
      limit: 100,
      boardUuid: 'board-1',
      moduleUuid: 'module-1',
      status: 'RUNNING',
    })
    wrapper.unmount()
  })

  it('opens real instance details with nodes and endpoint exposure', async () => {
    const wrapper = await mountPage()
    clickButton('Details')
    await flushPromises()

    expect(adminGet).toHaveBeenCalledWith(running.uuid)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Application')
    expect(text).toContain('10.0.0.5:8080')
    expect(text).toContain('PRIVATE')
    expect(text).toContain('3600 s')
    wrapper.unmount()
  })

  it('confirms destroy before sending the lifecycle action', async () => {
    const wrapper = await mountPage()
    clickButton('Details')
    await flushPromises()
    clickButton('Destroy…')
    await flushPromises()

    expect(document.body.textContent).toContain('Destroy instance')
    expect(adminAction).not.toHaveBeenCalled()

    clickButton('Destroy instance')
    await flushPromises()
    expect(adminAction).toHaveBeenCalledWith(running.uuid, 'DESTROY')
    wrapper.unmount()
  })

  it('separates disabled, unexpected and non-admin states', async () => {
    adminList.mockRejectedValue(apiError(503, 'FEATURE_DISABLED', 'Runtime instances are disabled'))
    let wrapper = await mountPage()
    expect(wrapper.text()).toContain('Runtime instances are disabled')
    expect(wrapper.text()).not.toContain('No instances')
    wrapper.unmount()

    adminList.mockReset().mockRejectedValue(apiError(404, 'NOT_FOUND', 'Not found'))
    wrapper = await mountPage()
    expect(wrapper.text()).toContain('Could not list instances')
    expect(wrapper.text()).not.toContain('Runtime instances are disabled')
    wrapper.unmount()

    adminList.mockReset().mockResolvedValue({ items: [], limit: 100, offset: 0, total: 0 })
    roles.value = ['user']
    wrapper = await mountPage()
    expect(adminList).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Administrator access required')
    wrapper.unmount()
  })
})
