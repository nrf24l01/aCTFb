import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminProjectPage from '@/features/admin/pages/AdminProjectPage.vue'
import type { Project, ProjectDraft } from '@/shared/types/api'

const get = vi.fn()
const draft = vi.fn()
const saveDraft = vi.fn()
const commit = vi.fn()
const historyApi = vi.fn()
const releasesApi = vi.fn()
const publishApi = vi.fn()

vi.mock('@/features/projects/api', () => ({
  projectsApi: {
    get: (...args: unknown[]) => get(...args),
    draft: (...args: unknown[]) => draft(...args),
    saveDraft: (...args: unknown[]) => saveDraft(...args),
    commit: (...args: unknown[]) => commit(...args),
    history: (...args: unknown[]) => historyApi(...args),
    releases: (...args: unknown[]) => releasesApi(...args),
    publish: (...args: unknown[]) => publishApi(...args),
  },
}))

// The page loads the editor via defineAsyncComponent, and VTU/Vue probe the
// resolved module namespace for flags and a name. A plain vi.mock namespace
// throws on unknown keys, so the namespace here *is* the stub component and a
// proxy answers unknown keys with undefined.
function stubModule(component: object): Record<PropertyKey, unknown> {
  // The namespace doubles as the component so both module and default reads work.
  const stub = component as Record<PropertyKey, unknown>
  stub.default = stub
  stub.__isTeleport = false
  stub.__isKeepAlive = false
  stub.__async = false
  return new Proxy(stub, {
    has: () => true,
    get: (target, key) => target[key],
  })
}

vi.mock('@/features/projects/components/CodeEditor.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return stubModule(
    defineComponent({
      name: 'CodeEditor',
      props: {
        modelValue: { type: String, default: '' },
        path: { type: String, required: true },
      },
      emits: ['update:modelValue'],
      setup(props, { emit }) {
        return () =>
          h('textarea', {
            'aria-label': 'Draft editor',
            value: props.modelValue,
            onInput: (event: Event) =>
              emit('update:modelValue', (event.target as HTMLTextAreaElement).value),
          })
      },
    }),
  )
})

vi.mock('@/features/projects/components/ImportDialog.vue', () =>
  stubModule({ name: 'ImportDialog', template: '<div />' }),
)

const routerState = vi.hoisted(() => ({
  route: null as unknown as { params: Record<string, string> },
  leave: [] as Array<(to: { fullPath: string }) => boolean>,
  update: [] as Array<(to: unknown, from: unknown) => boolean>,
  push: vi.fn(),
}))
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  routerState.route = reactive({ params: { projectUuid: 'p1' } })
  return {
    useRoute: () => routerState.route,
    useRouter: () => ({ push: routerState.push }),
    onBeforeRouteLeave: (guard: typeof routerState.leave[number]) => routerState.leave.push(guard),
    onBeforeRouteUpdate: (guard: typeof routerState.update[number]) => routerState.update.push(guard),
  }
})

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({
    state: { status: 'authenticated', user: { uuid: 'admin', roles: ['admin'] } },
  }),
}))

function projectFor(uuid: string): Project {
  return {
    id: uuid,
    ownerId: 'admin',
    slug: `slug-${uuid}`,
    name: `Project ${uuid}`,
    kind: 'TASK',
    accessScope: 'PRIVATE',
    createdAt: '2026-12-01T09:00:00Z',
    updatedAt: '2026-12-02T09:00:00Z',
  }
}

function draftFor(uuid: string): ProjectDraft {
  return {
    projectId: uuid,
    revision: 7,
    paths: [{ path: 'README.md', mode: '100644', content: btoa('hello') }],
  }
}

async function mountPage() {
  const wrapper = mount(AdminProjectPage)
  // load() resolves, then the defineAsyncComponent CodeEditor needs its own
  // tick before the stubbed editor appears in the DOM.
  await flushPromises()
  await nextTick()
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  get.mockReset()
  draft.mockReset()
  saveDraft.mockReset()
  commit.mockReset()
  historyApi.mockReset()
  releasesApi.mockReset()
  publishApi.mockReset()
  routerState.leave.length = 0
  routerState.update.length = 0
  get.mockResolvedValue(projectFor('p1'))
  draft.mockResolvedValue(draftFor('p1'))
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminProjectPage discard guard', () => {
  it('leaves freely while the draft is clean', async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).not.toContain('unsaved changes')
    expect(routerState.leave).toHaveLength(1)
    expect(routerState.leave.at(-1)?.({ fullPath: '/admin' })).toBe(true)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it('blocks leaving and warns before unload while a draft edit is unsaved', async () => {
    const wrapper = await mountPage()
    const field = wrapper.get('textarea[aria-label="Draft editor"]')
    await field.setValue('dirty content')
    expect(wrapper.text()).toContain('unsaved changes')
    expect(routerState.leave.at(-1)?.({ fullPath: '/admin' })).toBe(false)
    await flushPromises()
    expect(document.body.textContent).toContain('Discard unsaved changes?')
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    wrapper.unmount()
  })
})
