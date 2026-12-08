import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { useEditorPageGuard } from './useEditorPageGuard'

/**
 * Regression coverage for the real router, not a guard mock.
 *
 * Vue Router reuses the component instance for a param change on the same route
 * record, so `onBeforeRouteLeave` never runs. Before this fix the page's reload
 * watcher then replaced the loaded record and overwrote the dirty draft with no
 * prompt. These tests register the guard through the actual router and assert
 * the navigation is cancelled until the author confirms.
 */
type GuardApi = ReturnType<typeof useEditorPageGuard>

let guardApi: GuardApi | null = null
const dirty = ref(false)
const loads: string[] = []

const EditorHarness = defineComponent({
  setup() {
    guardApi = useEditorPageGuard(() => dirty.value, { identityParams: ['boardUuid'] })
    return () => h('div', { 'data-test': 'editor' }, 'editor')
  },
})

const OtherPage = defineComponent({
  setup() {
    return () => h('div', { 'data-test': 'other' }, 'other')
  },
})

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/admin/boards/:boardUuid/settings',
        name: 'admin-board-settings',
        component: EditorHarness,
      },
      { path: '/admin/boards/:boardUuid', name: 'admin-board', component: OtherPage },
    ],
  })
}

async function mountAt(path: string) {
  const router = createTestRouter()
  await router.push(path)
  const wrapper = mount(
    defineComponent({ setup: () => () => h(RouterView) }),
    { global: { plugins: [router] } },
  )
  await flushPromises()
  return { router, wrapper }
}

afterEach(() => {
  guardApi = null
  dirty.value = false
  loads.length = 0
  document.body.innerHTML = ''
})

describe('useEditorPageGuard same-record param changes', () => {
  it('cancels a param change on the same route record while the form is dirty', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')
    expect(guardApi).not.toBeNull()
    dirty.value = true

    await router.push('/admin/boards/board-b/settings')
    await flushPromises()

    // The URL and the rendered record stay on the original board, so the page's
    // reload watcher never fires and the draft is untouched.
    expect(router.currentRoute.value.params.boardUuid).toBe('board-a')
    expect(guardApi!.discardOpen.value).toBe(true)
    expect(guardApi!.pendingPath.value).toBe('/admin/boards/board-b/settings')

    wrapper.unmount()
  })

  it('completes the blocked navigation after a single confirmation', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')
    dirty.value = true

    await router.push('/admin/boards/board-b/settings')
    await flushPromises()
    expect(router.currentRoute.value.params.boardUuid).toBe('board-a')

    await guardApi!.discardAndLeave()
    await flushPromises()

    expect(router.currentRoute.value.params.boardUuid).toBe('board-b')
    expect(guardApi!.discardOpen.value).toBe(false)
    expect(guardApi!.pendingPath.value).toBeNull()

    wrapper.unmount()
  })

  it('never prompts for a query-only change on the same record', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')
    dirty.value = true

    await router.push('/admin/boards/board-a/settings?section=access')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/admin/boards/board-a/settings?section=access')
    expect(guardApi!.discardOpen.value).toBe(false)
    expect(guardApi!.pendingPath.value).toBeNull()

    wrapper.unmount()
  })

  it('allows a param change when the form is clean', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')

    await router.push('/admin/boards/board-b/settings')
    await flushPromises()

    expect(router.currentRoute.value.params.boardUuid).toBe('board-b')
    expect(guardApi!.discardOpen.value).toBe(false)

    wrapper.unmount()
  })

  it('keeps the existing leave guard for another route record', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')
    dirty.value = true

    await router.push('/admin/boards/board-a')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('admin-board-settings')
    expect(guardApi!.discardOpen.value).toBe(true)

    await guardApi!.discardAndLeave()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-board')

    wrapper.unmount()
  })

  it('lets a save-driven navigation through without a second prompt', async () => {
    const { router, wrapper } = await mountAt('/admin/boards/board-a/settings')
    dirty.value = true

    await guardApi!.navigate(() => router.replace('/admin/boards/board-b/settings'))
    await flushPromises()

    expect(router.currentRoute.value.params.boardUuid).toBe('board-b')
    expect(guardApi!.discardOpen.value).toBe(false)

    wrapper.unmount()
  })
})
