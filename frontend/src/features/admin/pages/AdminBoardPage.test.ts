import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminBoardPage from '@/features/admin/pages/AdminBoardPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { audiencesApi } from '@/features/audiences/api'
import type { AdminModule, BoardPermissionsResponse, PermissionCode } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'
const secondModuleUuid = '44444444-4444-4444-8444-444444444444'

const routeState = vi.hoisted(() => ({
  route: {
    params: { boardUuid: '11111111-1111-4111-8111-111111111111' },
    query: {} as Record<string, string>,
  },
  replace: vi.fn(),
  push: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState.route,
  useRouter: () => ({ replace: routeState.replace, push: routeState.push }),
}))

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getAdminBoard: vi.fn(),
    listAdminModules: vi.fn(),
    getMyPermissions: vi.fn(),
    getBoardJoinCodeStatus: vi.fn(),
    getBoardInviteCode: vi.fn(),
    rotateBoardInviteCode: vi.fn(),
    boardAction: vi.fn(),
    deleteBoard: vi.fn(),
    updateBoard: vi.fn(),
    createBoard: vi.fn(),
    createModule: vi.fn(),
    updateModule: vi.fn(),
    deleteModule: vi.fn(),
  },
}))

vi.mock('@/features/audiences/api', () => ({
  audiencesApi: { adminList: vi.fn() },
}))

const getAdminBoard = vi.mocked(boardsApi.getAdminBoard)
const listAdminModules = vi.mocked(boardsApi.listAdminModules)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const getJoinCodeStatus = vi.mocked(boardsApi.getBoardJoinCodeStatus)
const getInviteCode = vi.mocked(boardsApi.getBoardInviteCode)
const boardAction = vi.mocked(boardsApi.boardAction)
const adminList = vi.mocked(audiencesApi.adminList)

const board = {
  uuid: boardUuid,
  slug: 'studio-board',
  name: 'Studio board',
  description: '',
  moduleTypes: [],
  modulesCount: 2,
  participationMode: 'INDIVIDUAL' as const,
  registrationMode: 'INVITE_ONLY' as const,
  visibility: 'PRIVATE' as const,
  accessMode: 'INVITE' as const,
  status: 'DRAFT' as const,
  rating: { visibility: 'PUBLIC' as const },
  joined: false,
  teamSettings: null,
  accessGroupUuids: [],
  canParticipate: false,
}

const moduleItem: AdminModule = {
  uuid: moduleUuid,
  boardUuid,
  name: 'Workspace FLAG',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 0,
  description: 'Flag tasks',
  enabled: true,
  preview: false,
  canParticipate: false,
  taskInstanceSettings: null,
}

const secondModule: AdminModule = {
  ...moduleItem,
  uuid: secondModuleUuid,
  name: 'Workspace MANUAL',
  allowedTaskTypes: ['MANUAL'],
  order: 1,
}

const ownerPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: ['board_owner'],
  permissions: [
    'board.read',
    'board.update',
    'board.publish',
    'board.delete',
    'board.staff.manage',
    'module.create',
    'module.update',
    'module.delete',
    'module.tasks.manage',
    'module.submissions.read',
    'module.submissions.review',
    'platform.access_groups.manage',
  ] as PermissionCode[],
  modules: [],
}

const reviewerPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: ['reviewer'],
  permissions: ['board.read', 'module.submissions.read', 'module.submissions.review'] as PermissionCode[],
  modules: [],
}

const mounted: Array<{ unmount: () => void }> = []

function mountPage() {
  const wrapper = mount(AdminBoardPage, {
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: {
          props: ['to'],
          template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
        },
        AdminModuleSection: {
          props: ['module', 'boardUuid', 'canEditModule', 'canDeleteModule', 'canManageTasks'],
          emits: ['delete-module', 'changed'],
          template: `<div data-test="module-section" :data-module="module.uuid"
            :data-can-edit="String(canEditModule)" :data-can-manage-tasks="String(canManageTasks)">
            <button data-test="emit-changed" @click="$emit('changed')">changed</button>
          </div>`,
        },
        ReviewSubmissionsPanel: {
          props: ['boardUuid', 'modules', 'permissions', 'canReview'],
          template: '<div data-test="review-panel" :data-can-review="String(canReview)" />',
        },
      },
    },
  })
  mounted.push(wrapper)
  return wrapper
}

async function mountLoaded() {
  const wrapper = mountPage()
  await flushPromises()
  return wrapper
}

function buttonByText(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.findAll('button').find((button) => button.text().includes(text))
}

beforeEach(() => {
  routeState.route.query = {}
  routeState.replace.mockReset()
  routeState.push.mockReset()
  getAdminBoard.mockReset()
  listAdminModules.mockReset()
  getMyPermissions.mockReset()
  getJoinCodeStatus.mockReset()
  getInviteCode.mockReset()
  boardAction.mockReset()
  adminList.mockReset()

  getAdminBoard.mockResolvedValue(board)
  listAdminModules.mockResolvedValue({ items: [moduleItem, secondModule], total: 2, limit: 100, offset: 0 })
  getMyPermissions.mockResolvedValue(ownerPermissions)
  getJoinCodeStatus.mockResolvedValue({ configured: false, revision: 0, updatedAt: null })
  adminList.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 })
})

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

describe('AdminBoardPage studio navigation', () => {
  it('renders no second destination navigation: the shell owns Studio destinations', async () => {
    const wrapper = await mountLoaded()

    expect(wrapper.find('nav[aria-label="Board Studio sections"]').exists()).toBe(false)
    expect(wrapper.find('[aria-current="page"]').exists()).toBe(false)
    // No duplicate destination links for sections the shell already lists.
    const headerLinks = wrapper
      .findAll('a')
      .map((link) => link.attributes('data-to') ?? '')
    expect(headerLinks.some((to) => to.includes('/settings'))).toBe(false)
    expect(headerLinks.some((to) => to.includes('/staff'))).toBe(false)
    wrapper.unmount()
  })

  it('keeps the back link with an SVG chevron and exactly one participant-view link', async () => {
    const wrapper = await mountLoaded()

    const backLink = wrapper.findAll('a').find((link) => link.text().includes('Admin boards'))
    expect(backLink).toBeDefined()
    const icon = backLink!.find('svg.lucide-chevron-left')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(document.body.textContent ?? '').not.toContain('‹')

    const participantLinks = wrapper
      .findAll('a')
      .filter((link) => link.text().includes('View as participant'))
    expect(participantLinks).toHaveLength(1)
    expect(participantLinks[0].attributes('data-to')).toBe(JSON.stringify(`/boards/${boardUuid}`))
    wrapper.unmount()
  })

  it('still resolves every query section contract', async () => {
    routeState.route.query = { section: 'content' }
    const content = await mountLoaded()
    expect(content.find('[data-slot="studio-content"]').exists()).toBe(true)
    content.unmount()

    routeState.route.query = { section: 'reviews' }
    const reviews = await mountLoaded()
    expect(reviews.find('[data-test="review-panel"]').exists()).toBe(true)
    reviews.unmount()

    routeState.route.query = { section: 'access' }
    const access = await mountLoaded()
    expect(access.find('#join-code-heading').exists()).toBe(true)
    access.unmount()

    routeState.route.query = { section: 'settings' }
    const settings = await mountLoaded()
    expect(settings.find('[data-slot="board-info"]').exists()).toBe(true)
    settings.unmount()
  })

  it('falls back to the first authorized section for an unknown ?section=', async () => {
    routeState.route.query = { section: 'nonsense' }
    const wrapper = await mountLoaded()

    expect(wrapper.find('[data-slot="studio-content"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('hides content, access and settings from a reviewer-only scope', async () => {
    getMyPermissions.mockResolvedValue(reviewerPermissions)
    routeState.route.query = { section: 'reviews' }
    const wrapper = await mountLoaded()

    expect(wrapper.find('[data-test="review-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="studio-content"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the no-access state when the effective permissions are empty', async () => {
    getMyPermissions.mockResolvedValue({ boardUuid, roles: [], permissions: [], modules: [] })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('No board management access')
    expect(wrapper.find('[data-slot="studio-content"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('AdminBoardPage content master-detail', () => {
  it('selects one module at a time instead of stacking every module section', async () => {
    const wrapper = await mountLoaded()

    const content = wrapper.get('[data-slot="studio-content"]')
    expect(content.findAll('[data-test="module-section"]')).toHaveLength(1)
    expect(content.get('[data-test="module-section"]').attributes('data-module')).toBe(moduleUuid)

    const moduleButtons = content.get('nav[aria-label="Modules"]').findAll('button')
    expect(moduleButtons.map((button) => button.text())).toEqual([
      'Workspace FLAGFlag challenges',
      'Workspace MANUALManual review',
    ])
    // Scoped capabilities reach the section.
    expect(content.get('[data-test="module-section"]').attributes('data-can-edit')).toBe('true')
    expect(content.get('[data-test="module-section"]').attributes('data-can-manage-tasks')).toBe('true')
    wrapper.unmount()
  })

  it('offers a compact module picker for narrow layouts', async () => {
    const wrapper = await mountLoaded()

    const picker = wrapper.get('#studio-module-picker')
    expect((picker.element as HTMLSelectElement).value).toBe(moduleUuid)
    const options = picker.findAll('option').map((option) => option.text())
    expect(options).toEqual([
      'Workspace FLAG — Flag challenges',
      'Workspace MANUAL — Manual review',
    ])
    await picker.setValue(secondModuleUuid)
    expect(routeState.replace).toHaveBeenCalledWith({
      path: `/admin/boards/${boardUuid}`,
      query: { section: 'content', module: secondModuleUuid },
    })
    wrapper.unmount()
  })

  it('preserves server module order and the ?module= selection', async () => {
    routeState.route.query = { module: secondModuleUuid }
    const wrapper = await mountLoaded()

    expect(wrapper.get('[data-test="module-section"]').attributes('data-module')).toBe(secondModuleUuid)
    wrapper.unmount()
  })

  it('finds an explicitly selected module beyond the first server page', async () => {
    routeState.route.query = { module: secondModuleUuid }
    listAdminModules.mockImplementation(async (_uuid, query) => query?.offset
      ? { items: [secondModule], total: 101, limit: 100, offset: 100 }
      : { items: Array.from({ length: 100 }, (_, i) => ({ ...moduleItem, uuid: `page-one-${i}` })), total: 101, limit: 100, offset: 0 })
    const wrapper = await mountLoaded()
    expect(listAdminModules).toHaveBeenCalledWith(boardUuid, { limit: 100, offset: 100 })
    expect(wrapper.get('[data-test="module-section"]').attributes('data-module')).toBe(secondModuleUuid)
    wrapper.unmount()
  })

  it('does not silently substitute the first module for an unavailable requested module', async () => {
    routeState.route.query = { module: 'removed-module' }
    const wrapper = await mountLoaded()
    expect(wrapper.find('[data-test="module-section"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Selected module is unavailable')
    wrapper.unmount()
  })

  it('writes the selected module to the query as presentation state', async () => {
    const wrapper = await mountLoaded()

    const manual = wrapper
      .get('nav[aria-label="Modules"]')
      .findAll('button')
      .find((button) => button.text().includes('Workspace MANUAL'))!
    await manual.trigger('click')

    expect(routeState.replace).toHaveBeenCalledWith({
      path: `/admin/boards/${boardUuid}`,
      query: { section: 'content', module: secondModuleUuid },
    })
    wrapper.unmount()
  })

  it('keeps join codes out of the content section', async () => {
    const wrapper = await mountLoaded()

    expect(wrapper.find('#join-code-heading').exists()).toBe(false)
    expect(getJoinCodeStatus).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('offers module creation in both the rail and the compact picker only', async () => {
    const wrapper = await mountLoaded()

    const createLinks = wrapper.findAll('a').filter((link) => link.text().includes('Create module'))
    expect(createLinks.length).toBeGreaterThan(0)
    for (const link of createLinks) {
      expect(link.attributes('data-to')).toBe(JSON.stringify(`/admin/boards/${boardUuid}/modules/new`))
    }
    wrapper.unmount()
  })

  it('refreshes the board after a task change without unmounting the loaded section', async () => {
    const wrapper = await mountLoaded()

    getAdminBoard.mockClear()
    await wrapper.get('[data-test="emit-changed"]').trigger('click')
    await flushPromises()

    expect(getAdminBoard).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="module-section"]').exists()).toBe(true)
    // No page-level skeleton replaced the working pane.
    expect(wrapper.find('[role="status"][aria-label="Loading"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('reports a failed background refresh without discarding the section', async () => {
    const wrapper = await mountLoaded()

    getAdminBoard.mockRejectedValueOnce(new Error('network down'))
    await wrapper.get('[data-test="emit-changed"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not refresh this board')
    expect(wrapper.find('[data-test="module-section"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('AdminBoardPage access section', () => {
  it('mounts the canonical join code panel and links to the staff page', async () => {
    routeState.route.query = { section: 'access' }
    const wrapper = await mountLoaded()

    expect(getJoinCodeStatus).toHaveBeenCalledWith(boardUuid)
    expect(document.body.textContent).toContain('Generate join code')
    expect(wrapper.find('[data-slot="studio-content"]').exists()).toBe(false)
    const staffLink = wrapper.findAll('a').find((link) => link.text().includes('Open staff & access'))
    expect(staffLink).toBeDefined()
    wrapper.unmount()
  })

  it('offers the legacy invite reveal only as an explicit advanced action', async () => {
    routeState.route.query = { section: 'access' }
    const wrapper = await mountLoaded()

    const legacyButton = buttonByText(wrapper, 'Legacy invite code')
    expect(legacyButton).toBeDefined()
    await legacyButton!.trigger('click')
    await flushPromises()

    expect(document.querySelector('#invite-code-heading')).not.toBeNull()
    expect(getInviteCode).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('AdminBoardPage settings section', () => {
  it('keeps lifecycle controls inside a labelled disclosure that starts collapsed', async () => {
    routeState.route.query = { section: 'settings' }
    const wrapper = await mountLoaded()

    const disclosure = wrapper.get('[data-slot="lifecycle-disclosure"]')
    const toggle = disclosure.get('button[aria-label="Show lifecycle actions"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBeUndefined()
    expect(wrapper.find('#lifecycle-body').exists()).toBe(false)
    expect(buttonByText(wrapper, 'Publish')).toBeUndefined()
    expect(buttonByText(wrapper, 'Archive board')).toBeUndefined()

    await toggle.trigger('click')
    expect(wrapper.get('#lifecycle-body').text()).toContain('Only a global admin holds board.delete.')
    expect(buttonByText(wrapper, 'Publish')).toBeDefined()
    expect(buttonByText(wrapper, 'Archive board')).toBeDefined()
    wrapper.unmount()
  })

  it('requires confirmation before archiving and keeps action errors outside the disclosure body', async () => {
    routeState.route.query = { section: 'settings' }
    const wrapper = await mountLoaded()

    await wrapper.get('[data-slot="lifecycle-disclosure"] button[aria-label="Show lifecycle actions"]').trigger('click')
    await buttonByText(wrapper, 'Archive board')!.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('Archiving hides the board from participants.')
    expect(boardAction).not.toHaveBeenCalled()

    boardAction.mockRejectedValue(new Error('server refused'))
    // Publishing opens the §1 summary dialog; the action runs on confirm.
    await buttonByText(wrapper, 'Publish')!.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('Publish this board?')
    const confirm = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.trim() === 'Publish board',
    )
    expect(confirm).toBeTruthy()
    confirm!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    expect(wrapper.text()).toContain('Board action failed')
    expect(wrapper.get('#lifecycle-body').text()).not.toContain('Board action failed')
    wrapper.unmount()
  })

  it('marks the legacy access combination as inherited, not converted', async () => {
    routeState.route.query = { section: 'settings' }
    getAdminBoard.mockResolvedValue({ ...board, accessMode: 'LEGACY' })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Custom access rules')
    expect(document.body.textContent).toContain('Discovery is restricted.')
    expect(document.body.textContent).toContain('Registration is by invitation.')
    expect(document.body.textContent).not.toContain('Its current behaviour is unchanged.')
    wrapper.unmount()
  })
})
