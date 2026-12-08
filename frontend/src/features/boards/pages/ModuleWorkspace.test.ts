import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ModuleWorkspace from './ModuleWorkspace.vue'

const refreshProgress = vi.fn()

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'account-1' } } }),
}))

/** The grid keeps real DOM state (an input value) to prove it is never remounted. */
const ModulePageStub = defineComponent({
  setup(_props, { expose }) {
    expose({ refreshProgress })
    return {}
  },
  template: `
    <div>
      <h1 data-module-heading tabindex="-1">Module</h1>
      <input aria-label="Grid state" />
      <a data-task-uuid="task-1" href="#task-1">Task one</a>
    </div>
  `,
})

/** The stub exposes a manual draft flag exactly like the real dialog does. */
const TaskDialogStub = defineComponent({
  props: ['boardUuid', 'moduleUuid', 'taskUuid'],
  emits: ['close', 'submitted'],
  setup(_props, { expose }) {
    const dirty = ref(false)
    expose({ dirty })
    return { dirty }
  },
  template: `
    <div data-test="dialog" :data-task-uuid="taskUuid" :data-dirty="String(dirty)">
      <button data-test="make-dirty" @click="dirty = true">Type</button>
      <button data-test="make-clean" @click="dirty = false">Clean</button>
      <button data-test="close" @click="$emit('close')">Close</button>
      <button data-test="submit" @click="$emit('submitted')">Submit</button>
    </div>
  `,
})

function buildRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/boards/:boardUuid/modules/:moduleUuid',
        name: 'module',
        component: ModuleWorkspace,
      },
      {
        path: '/boards/:boardUuid/modules/:moduleUuid/tasks/:taskUuid',
        name: 'task',
        component: { template: '<div data-test="standalone">Standalone task</div>' },
      },
      { path: '/boards', name: 'boards', component: { template: '<div>Boards</div>' } },
    ],
  })
}

async function mountWorkspace(router: ReturnType<typeof buildRouter>) {
  const wrapper = mount({ template: '<RouterView />' }, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: { ModulePage: ModulePageStub, TaskDialog: TaskDialogStub },
    },
  })
  await flushPromises()
  return wrapper
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll('button')]
    .find((item) => item.textContent?.trim() === text)
}

function confirmOpen(): boolean {
  return document.body.textContent?.includes('Discard your unsaved answer?') === true
}

beforeEach(() => {
  refreshProgress.mockReset()
  refreshProgress.mockResolvedValue(undefined)
})

afterEach(() => {
  document.body.innerHTML = ''
  Object.defineProperty(window.history, 'state', { configurable: true, value: null })
})

describe('module workspace task overlay', () => {
  it('opens the task overlay from ?task without remounting or hiding the grid', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await wrapper.get('input').setValue('SQL')

    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()

    expect(wrapper.get('[data-test="dialog"]').attributes('data-task-uuid')).toBe('task-1')
    // Same grid instance, same filter state, no split pane and no second reader.
    expect(wrapper.get('input').element.value).toBe('SQL')
    expect(wrapper.find('.module-workspace__grid').exists()).toBe(true)
    expect(wrapper.find('.module-workspace--split').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="dialog"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('closes to the module URL and returns focus to the originating tile', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()
    await nextTick()

    expect(router.currentRoute.value.query.task).toBeUndefined()
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-task-uuid="task-1"]').element)
    wrapper.unmount()
  })

  it('falls back to the module heading when the originating tile is no longer rendered', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()

    // A revalidation removed the tile (filter change, deletion, revoked access).
    wrapper.get('[data-task-uuid="task-1"]').element.remove()
    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()
    await nextTick()

    expect(document.activeElement).toBe(wrapper.get('[data-module-heading]').element)
    wrapper.unmount()
  })

  it('closes with Back and reopens with Forward', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)

    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)

    router.back()
    await flushPromises()
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false)

    router.forward()
    await flushPromises()
    expect(wrapper.get('[data-test="dialog"]').attributes('data-task-uuid')).toBe('task-1')
    wrapper.unmount()
  })

  it('restores the overlay for a direct or refreshed overlay URL', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m?task=task-1')
    const wrapper = await mountWorkspace(router)

    expect(wrapper.get('[data-test="dialog"]').attributes('data-task-uuid')).toBe('task-1')
    expect(wrapper.find('input').exists()).toBe(true)
    wrapper.unmount()
  })

  it('leaves the module in place when a direct overlay URL is closed', async () => {
    // No in-app history entry behind a shared/direct overlay URL: closing must
    // replace the URL instead of navigating off-site.
    const router = buildRouter()
    await router.push('/boards/b/modules/m?task=task-1')
    const wrapper = await mountWorkspace(router)

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('module')
    expect(router.currentRoute.value.query.task).toBeUndefined()
    wrapper.unmount()
  })

  it('refreshes progress after a canonical submission without resetting the grid', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await wrapper.get('input').setValue('beta')
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()

    await wrapper.get('[data-test="submit"]').trigger('click')
    await flushPromises()

    expect(refreshProgress).toHaveBeenCalledTimes(1)
    expect(wrapper.get('input').element.value).toBe('beta')
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('revalidates the current module when the tab regains focus', async () => {
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)

    window.dispatchEvent(new Event('focus'))
    await flushPromises()

    expect(refreshProgress).toHaveBeenCalledTimes(1)
    wrapper.unmount()

    // Unmounted: no listener may keep refreshing a dead workspace.
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(refreshProgress).toHaveBeenCalledTimes(1)
  })
})

describe('module workspace close target', () => {
  it('uses Back only when the previous entry is this module without a task', async () => {
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      value: { back: '/boards/b/modules/m?view=grid' },
    })
    const router = buildRouter()
    await router.push('/boards/b/modules/m?view=grid')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { view: 'grid', task: 'task-1' } })
    await flushPromises()
    const back = vi.spyOn(router, 'back')

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()

    expect(back).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each([
    ['another module', '/boards/b/modules/other'],
    ['another board', '/boards/other/modules/m'],
    ['an offsite in-app route', '/boards'],
    ['the same module with another open task', '/boards/b/modules/m?task=task-9'],
  ])('never navigates Back into %s', async (_label, backPath) => {
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      value: { back: backPath },
    })
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()
    const back = vi.spyOn(router, 'back')

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()

    expect(back).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('module')
    expect(router.currentRoute.value.params.moduleUuid).toBe('m')
    expect(router.currentRoute.value.query.task).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps unrelated safe module query parameters when replacing the URL', async () => {
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      value: { back: '/boards/other/modules/x' },
    })
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { view: 'list', task: 'task-1' } })
    await flushPromises()

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query).toEqual({ view: 'list' })
    wrapper.unmount()
  })
})

describe('overlay dismissal wiring', () => {
  it('turns one real outside pointer into exactly one close and one router.back', async () => {
    // The real TaskDialog is mounted here: Reka emits `pointerDownOutside` and
    // then `dismiss`, and handling both would close twice, skipping a history
    // entry through a second router.back().
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      value: { back: '/boards/b/modules/m' },
    })
    const router = buildRouter()
    await router.push('/boards/b/modules/m')
    const wrapper = mount({ template: '<RouterView />' }, {
      attachTo: document.body,
      global: {
        plugins: [router],
        stubs: { ModulePage: ModulePageStub, TaskPage: { template: '<div data-test="reader">Reader</div>' } },
      },
    })
    await flushPromises()
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()
    const back = vi.spyOn(router, 'back')

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    const pointerDown = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.assign(pointerDown, { button: 0, ctrlKey: false })
    outside.dispatchEvent(pointerDown)
    await flushPromises()
    await flushPromises()

    expect(back).toHaveBeenCalledTimes(1)
    outside.remove()
    wrapper.unmount()
  })
})

describe('module workspace dirty manual draft', () => {
  /**
   * Real traversal stack: [before, module, overlay]. A discarded Back must
   * replay the recorded delta, not push a rebuilt destination, so Back and
   * Forward both keep working afterwards.
   */
  async function openDirtyOverlay() {
    const router = buildRouter()
    await router.push('/boards')
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await wrapper.get('input').setValue('SQL')
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()
    await wrapper.get('[data-test="make-dirty"]').trigger('click')
    await flushPromises()
    return { router, wrapper }
  }

  /**
   * Memory history keeps no `state.position`; its `location` is the current
   * queue entry, so an unchanged location proves the index did not move.
   */
  function entry(router: ReturnType<typeof buildRouter>) {
    return router.options.history.location
  }

  it('confirms before closing and keeps the draft, URL and history index on Stay', async () => {
    const { router, wrapper } = await openDirtyOverlay()
    const entryBefore = entry(router)

    router.back()
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.query.task).toBe('task-1')
    // Vue Router reverted the popstate: the current entry is unchanged.
    expect(entry(router)).toBe(entryBefore)
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(true)

    buttonByText('Cancel')!.click()
    await flushPromises()

    expect(confirmOpen()).toBe(false)
    expect(router.currentRoute.value.query.task).toBe('task-1')
    expect(entry(router)).toBe(entryBefore)
    expect(wrapper.get('[data-test="dialog"]').attributes('data-dirty')).toBe('true')
    expect(wrapper.get('input').element.value).toBe('SQL')
    wrapper.unmount()
  })

  it('discards a Back by replaying the traversal, keeping Back and Forward alive', async () => {
    const { router, wrapper } = await openDirtyOverlay()
    const overlayEntry = entry(router)

    router.back()
    await flushPromises()
    buttonByText('Discard answer')!.click()
    await flushPromises()

    // Landed on the module entry that preceded the overlay.
    expect(router.currentRoute.value.name).toBe('module')
    expect(router.currentRoute.value.query.task).toBeUndefined()
    expect(overlayEntry).toBe('/boards/b/modules/m?task=task-1')

    // Forward reopens the overlay: the entry was traversed, not destroyed.
    router.forward()
    await flushPromises()
    expect(router.currentRoute.value.query.task).toBe('task-1')
    expect(wrapper.get('[data-test="dialog"]').attributes('data-task-uuid')).toBe('task-1')

    // And Back still walks the real stack rather than a duplicated module entry.
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('module')
    expect(router.currentRoute.value.query.task).toBeUndefined()

    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('boards')
    wrapper.unmount()
  })

  it('closes through the close button with a dirty draft by replaying Back', async () => {
    const { router, wrapper } = await openDirtyOverlay()
    // An in-app close target: the previous entry is this module without a task.
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      value: { back: '/boards/b/modules/m' },
    })
    const back = vi.spyOn(router, 'back')

    await wrapper.get('[data-test="close"]').trigger('click')
    await flushPromises()
    expect(confirmOpen()).toBe(true)
    expect(back).toHaveBeenCalledTimes(1)

    buttonByText('Discard answer')!.click()
    await flushPromises()

    expect(router.currentRoute.value.query.task).toBeUndefined()
    router.forward()
    await flushPromises()
    expect(router.currentRoute.value.query.task).toBe('task-1')
    wrapper.unmount()
  })

  it('confirms before leaving the module entirely and preserves the stack after Discard', async () => {
    const { router, wrapper } = await openDirtyOverlay()

    void router.push('/boards')
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.name).toBe('module')

    buttonByText('Cancel')!.click()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('module')

    void router.push('/boards')
    await flushPromises()
    buttonByText('Discard answer')!.click()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('boards')
    // A programmatic push is replayed as a push, so the overlay is still one
    // Back step away instead of being erased from the stack.
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('module')
    expect(router.currentRoute.value.query.task).toBe('task-1')
    wrapper.unmount()
  })

  it('confirms before switching to another open task and replays that push', async () => {
    const { router, wrapper } = await openDirtyOverlay()

    void router.push({ path: '/boards/b/modules/m', query: { task: 'task-2' } })
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.query.task).toBe('task-1')

    buttonByText('Discard answer')!.click()
    await flushPromises()
    expect(router.currentRoute.value.query.task).toBe('task-2')
    wrapper.unmount()
  })

  it('never confirms for a clean FLAG overlay', async () => {
    const router = buildRouter()
    await router.push('/boards')
    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)
    await router.push({ path: '/boards/b/modules/m', query: { task: 'task-1' } })
    await flushPromises()

    router.back()
    await flushPromises()

    expect(confirmOpen()).toBe(false)
    expect(router.currentRoute.value.query.task).toBeUndefined()
    wrapper.unmount()
  })

  it('unsubscribes its history and afterEach listeners on unmount', async () => {
    const router = buildRouter()
    const listenStops: Array<ReturnType<typeof vi.fn>> = []
    const afterEachStops: Array<ReturnType<typeof vi.fn>> = []
    // A fresh stop per subscription: the router also subscribes internally and
    // unsubscribes on app unmount, so a shared mock could not tell them apart.
    vi.spyOn(router.options.history, 'listen').mockImplementation(() => {
      const stop = vi.fn()
      listenStops.push(stop)
      return stop
    })
    vi.spyOn(router, 'afterEach').mockImplementation(() => {
      const stop = vi.fn()
      afterEachStops.push(stop)
      return stop
    })

    await router.push('/boards/b/modules/m')
    const wrapper = await mountWorkspace(router)

    expect(listenStops.length).toBeGreaterThanOrEqual(1)
    expect(afterEachStops.length).toBeGreaterThanOrEqual(1)
    expect(listenStops.some((stop) => stop.mock.calls.length > 0)).toBe(false)

    wrapper.unmount()

    // Every subscription created here is released: no unbounded listener leak.
    expect(listenStops.every((stop) => stop.mock.calls.length === 1)).toBe(true)
    expect(afterEachStops.every((stop) => stop.mock.calls.length === 1)).toBe(true)
  })

  it('disposes its history listeners on unmount so a remount cannot double-prompt', async () => {
    const { router, wrapper } = await openDirtyOverlay()
    wrapper.unmount()

    // A second workspace on the same router must observe exactly one guard.
    const second = await mountWorkspace(router)
    await second.get('[data-test="make-dirty"]').trigger('click')
    await flushPromises()
    router.back()
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.query.task).toBe('task-1')
    second.unmount()
  })
})
