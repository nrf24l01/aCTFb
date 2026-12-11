import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminTemplateEditorPage from '@/features/admin/pages/AdminTemplateEditorPage.vue'
import { ApiError } from '@/shared/api/errors'
import type {
  DeploymentTemplate,
  DeploymentTemplateAllowlist,
  DeploymentTemplateDraft,
  DeploymentTemplateVersion,
} from '@/shared/types/api'

const get = vi.fn()
const getDraft = vi.fn()
const listVersions = vi.fn()
const putDraft = vi.fn()
const validate = vi.fn()
const preview = vi.fn()
const publish = vi.fn()
const diff = vi.fn()
const listAllowlists = vi.fn()
const createAllowlist = vi.fn()
const revokeAllowlist = vi.fn()
const listIntegrations = vi.fn()

vi.mock('@/features/templates/api', () => ({
  templatesApi: {
    get: (...args: unknown[]) => get(...args),
    getDraft: (...args: unknown[]) => getDraft(...args),
    listVersions: (...args: unknown[]) => listVersions(...args),
    putDraft: (...args: unknown[]) => putDraft(...args),
    validate: (...args: unknown[]) => validate(...args),
    preview: (...args: unknown[]) => preview(...args),
    publish: (...args: unknown[]) => publish(...args),
    diff: (...args: unknown[]) => diff(...args),
    listAllowlists: (...args: unknown[]) => listAllowlists(...args),
    createAllowlist: (...args: unknown[]) => createAllowlist(...args),
    revokeAllowlist: (...args: unknown[]) => revokeAllowlist(...args),
  },
}))

vi.mock('@/features/integrations/api', () => ({
  integrationsApi: { list: (...args: unknown[]) => listIntegrations(...args) },
}))

const routerState = vi.hoisted(() => ({
  route: null as unknown as { params: Record<string, string> },
  leave: [] as Array<(to: { fullPath: string }) => boolean>,
  update: [] as Array<(to: unknown, from: unknown) => boolean>,
  push: vi.fn(),
}))
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  routerState.route = reactive({ params: { templateUuid: 't1' } })
  return {
    useRoute: () => routerState.route,
    useRouter: () => ({ push: routerState.push }),
    onBeforeRouteLeave: (guard: typeof routerState.leave[number]) => routerState.leave.push(guard),
    onBeforeRouteUpdate: (guard: typeof routerState.update[number]) => routerState.update.push(guard),
  }
})

function templateFor(uuid: string): DeploymentTemplate {
  return {
    uuid,
    slug: `slug-${uuid}`,
    name: `Template ${uuid}`,
    description: `Bounded ${uuid}`,
    createdAt: '2026-12-01T09:00:00Z',
    updatedAt: '2026-12-02T09:00:00Z',
  }
}

function draftFor(uuid: string): DeploymentTemplateDraft {
  return {
    templateUuid: uuid,
    manifestYaml: `apiVersion: actfb.dev/v1alpha1\nmetadata:\n  slug: ${uuid}\n`,
    files: [],
    updatedAt: '2026-12-02T09:00:00Z',
  }
}

const versionTwo: DeploymentTemplateVersion = {
  uuid: 'v2',
  templateUuid: 't1',
  version: 2,
  digest: 'sha256:2222',
  publishedBy: 'admin',
  publishedAt: '2026-12-02T09:00:00Z',
}

const versionOne: DeploymentTemplateVersion = {
  ...versionTwo,
  uuid: 'v1',
  version: 1,
  digest: 'sha256:1111',
  publishedAt: '2026-12-01T09:00:00Z',
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

async function mountPage() {
  const wrapper = mount(AdminTemplateEditorPage, {
    attachTo: document.body,
    global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
  await flushPromises()
  return wrapper
}

function apiError(status: number, code: string): ApiError {
  return new ApiError(status, {
    code,
    message: 'Request failed',
    path: '/api/v2/admin/deployment-templates',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-template',
  })
}

beforeEach(() => {
  routerState.leave = []
  routerState.update = []
  routerState.push.mockReset()
  routerState.route.params.templateUuid = 't1'
  get.mockReset().mockImplementation((uuid: string) => Promise.resolve(templateFor(uuid)))
  getDraft.mockReset().mockImplementation((uuid: string) => Promise.resolve(draftFor(uuid)))
  listVersions.mockReset().mockResolvedValue({ items: [versionTwo, versionOne], limit: 100, offset: 0, total: 2 })
  putDraft.mockReset().mockImplementation((uuid: string, body: { manifestYaml: string; files: unknown[] }) =>
    Promise.resolve({ ...draftFor(uuid), ...body }),
  )
  validate.mockReset().mockResolvedValue({ valid: true, findings: [] })
  preview.mockReset().mockResolvedValue({
    nodes: [{ key: 'app', name: 'Application', kind: 'CONTAINER', action: 'CREATE' }],
    endpoints: [{ nodeKey: 'app', key: 'web', protocol: 'HTTP', exposure: 'PRIVATE' }],
    warnings: ['CPU request is not set'],
  })
  publish.mockReset().mockResolvedValue(versionTwo)
  diff.mockReset().mockResolvedValue({ fromVersion: 1, toVersion: 2, changes: [] })
  listAllowlists.mockReset().mockResolvedValue({ items: [] })
  createAllowlist.mockReset().mockResolvedValue({})
  revokeAllowlist.mockReset().mockResolvedValue(undefined)
  listIntegrations.mockReset().mockResolvedValue({ items: [], limit: 100, offset: 0, total: 0 })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminTemplateEditorPage draft and plan', () => {
  it('does not present validation for an obsolete manifest as current', async () => {
    const wrapper = await mountPage()
    let finish!: (value: { valid: boolean; findings: [] }) => void
    validate.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    clickButton('Validate')
    await flushPromises()
    await wrapper.get('textarea[aria-label="Template manifest YAML"]').setValue('newer: unvalidated')
    finish({ valid: true, findings: [] })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Manifest diagnostics: valid')
    expect(wrapper.text()).toContain('Unsaved changes')
    wrapper.unmount()
  })
  it('keeps visible line numbers synchronized with the editable YAML', async () => {
    const wrapper = await mountPage()
    await wrapper.get('textarea[aria-label="Template manifest YAML"]').setValue('one:\n  two: true\nthree: false')
    expect(wrapper.get('[data-slot="yaml-line-numbers"]').text()).toBe('1\n2\n3')
    expect(wrapper.get('[data-slot="yaml-line-numbers"]').attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })
  it('does not reload over edits made while an immutable version is publishing', async () => {
    const wrapper = await mountPage()
    let finish!: (value: DeploymentTemplateVersion) => void
    publish.mockImplementationOnce(() => new Promise<DeploymentTemplateVersion>((resolve) => { finish = resolve }))
    clickButton('Publish')
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')!
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    const field = wrapper.get('textarea[aria-label="Template manifest YAML"]')
    await field.setValue('newer: local')
    finish(versionTwo)
    await flushPromises()
    expect((field.element as HTMLTextAreaElement).value).toBe('newer: local')
    expect(wrapper.text()).toContain('Unsaved changes')
    wrapper.unmount()
  })
  it('guards dirty navigation and preserves edits typed while saving an older revision', async () => {
    const wrapper = await mountPage()
    const field = wrapper.get('textarea[aria-label="Template manifest YAML"]')
    await field.setValue('submitted: true')
    let finish!: (value: DeploymentTemplateDraft) => void
    putDraft.mockImplementationOnce(() => new Promise<DeploymentTemplateDraft>((resolve) => { finish = resolve }))
    clickButton('Save draft')
    await flushPromises()
    await field.setValue('later: unsaved')
    finish({ ...draftFor('t1'), manifestYaml: 'submitted: true' })
    await flushPromises()
    expect((field.element as HTMLTextAreaElement).value).toBe('later: unsaved')
    expect(wrapper.text()).toContain('Unsaved changes')
    expect(routerState.leave.at(-1)?.({ fullPath: '/admin/templates' })).toBe(false)
    await flushPromises()
    expect(document.body.textContent).toContain('Discard template changes?')
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    wrapper.unmount()
  })

  it('does not validate a revision changed during its prerequisite save', async () => {
    const wrapper = await mountPage()
    const field = wrapper.get('textarea[aria-label="Template manifest YAML"]')
    await field.setValue('submitted: true')
    let finish!: (value: DeploymentTemplateDraft) => void
    putDraft.mockImplementationOnce(() => new Promise<DeploymentTemplateDraft>((resolve) => { finish = resolve }))
    clickButton('Validate')
    await flushPromises()
    await field.setValue('later: unsaved')
    finish({ ...draftFor('t1'), manifestYaml: 'submitted: true' })
    await flushPromises()
    expect(validate).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Save your latest changes')
    wrapper.unmount()
  })
  it('loads the real draft, immutable versions and allowlist surface', async () => {
    const wrapper = await mountPage()

    expect(get).toHaveBeenCalledWith('t1')
    expect(getDraft).toHaveBeenCalledWith('t1')
    expect(listVersions).toHaveBeenCalledWith('t1', 100, 0)
    expect((wrapper.get('textarea[aria-label="Template manifest YAML"]').element as HTMLTextAreaElement).value)
      .toContain('metadata:')
    expect(wrapper.text()).toContain('Template t1')
    expect(wrapper.text()).toContain('slug-t1')
    expect(wrapper.text()).toContain('v2')
    expect(wrapper.text()).toContain('sha256:2222')
    expect(wrapper.text()).not.toContain('Unsaved changes')
    wrapper.unmount()
  })

  it('saves the draft before validating and never publishes', async () => {
    const wrapper = await mountPage()
    clickButton('Validate')
    await flushPromises()

    expect(putDraft).toHaveBeenCalledWith('t1', {
      manifestYaml: draftFor('t1').manifestYaml,
      files: [],
    })
    expect(validate).toHaveBeenCalledWith('t1')
    expect(publish).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Manifest diagnostics: valid')
    wrapper.unmount()
  })

  it('keeps the preview plan separate from applying or publishing', async () => {
    const wrapper = await mountPage()
    clickButton('Preview plan')
    await flushPromises()

    expect(putDraft).toHaveBeenCalledTimes(1)
    expect(preview).toHaveBeenCalledWith('t1')
    expect(publish).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Preview plan (not applied)')
    expect(wrapper.text()).toContain('CPU request is not set')
    wrapper.unmount()
  })

  it('publishes an immutable version only from the confirmed dialog', async () => {
    const wrapper = await mountPage()
    clickButton('Publish')
    await flushPromises()

    const note = document.getElementById('version-note') as HTMLTextAreaElement
    note.value = 'Initial release'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    const form = document.querySelector('[role="dialog"] form') as HTMLFormElement
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(putDraft).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledWith('t1', 'Initial release')
    expect(listVersions).toHaveBeenCalledTimes(2)
    expect(getDraft).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('blocks a draft save with a traversal path and shows unsaved changes', async () => {
    getDraft.mockResolvedValue({
      ...draftFor('t1'),
      files: [{ path: '../evil', contentBase64: 'YQ==' }],
    })
    const wrapper = await mountPage()

    const yaml = wrapper.get('textarea[aria-label="Template manifest YAML"]')
    await yaml.setValue('kind: DeploymentTemplate\nnodes: []\n')
    expect(wrapper.text()).toContain('Unsaved changes')

    clickButton('Save draft')
    await flushPromises()
    expect(putDraft).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Package path cannot contain empty, . or .. segments.')
    wrapper.unmount()
  })

  it('compares two immutable versions through the real diff contract', async () => {
    const wrapper = await mountPage()
    clickButton('Compare')
    await flushPromises()

    expect(diff).toHaveBeenCalledWith('t1', 2, 1)
    wrapper.unmount()
  })
})

describe('AdminTemplateEditorPage route and allowlist states', () => {
  it('reloads when the route points at another template instead of keeping stale data', async () => {
    const wrapper = await mountPage()
    routerState.route.params.templateUuid = 't2'
    await flushPromises()

    expect(get).toHaveBeenLastCalledWith('t2')
    expect(getDraft).toHaveBeenLastCalledWith('t2')
    expect(wrapper.text()).toContain('Template t2')
    expect(wrapper.text()).toContain('slug-t2')
    expect(wrapper.text()).not.toContain('Template t1')
    wrapper.unmount()
  })

  it('reports unregistered allowlist routes without hiding template authoring', async () => {
    listAllowlists.mockRejectedValue(apiError(404, 'NOT_FOUND'))
    const wrapper = await mountPage()

    expect(wrapper.find('textarea[aria-label="Template manifest YAML"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('does not register the allowlist endpoints')
    expect(document.getElementById('allowlist-board')).toBeNull()
    wrapper.unmount()
  })

  it('keeps an explicit disabled allowlist capability distinct from a 404', async () => {
    listAllowlists.mockRejectedValue(apiError(503, 'FEATURE_DISABLED'))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('reports as disabled')
    expect(wrapper.text()).not.toContain('does not register the allowlist endpoints')
    wrapper.unmount()
  })

  it('validates the allowlist form before binding a version', async () => {
    const wrapper = await mountPage()
    clickButton('Create allowlist')
    await flushPromises()

    expect(createAllowlist).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Choose an integration target.')
    wrapper.unmount()
  })

  it('confirms allowlist revocation before calling the backend', async () => {
    const allowlist: DeploymentTemplateAllowlist = {
      uuid: 'al1',
      templateVersionUuid: 'v2',
      boardUuid: 'b1',
      moduleUuid: null,
      targets: [{ kind: 'CONTAINER', integrationUuid: 'i1' }],
      approvedByUuid: 'admin',
      createdAt: '2026-12-02T09:00:00Z',
      revokedAt: null,
    }
    listAllowlists.mockResolvedValue({ items: [allowlist] })
    const wrapper = await mountPage()
    clickButton('Revoke…')
    await flushPromises()

    expect(document.body.textContent).toContain('Revoke allowlist')
    expect(revokeAllowlist).not.toHaveBeenCalled()
    clickButton('Revoke allowlist')
    await flushPromises()
    expect(revokeAllowlist).toHaveBeenCalledWith('t1', 'al1')
    wrapper.unmount()
  })
})
