import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent } from 'vue'
import { describe, expect, it } from 'vitest'
import ModuleWorkspace from './ModuleWorkspace.vue'

describe('persistent module workspace', () => {
  it('reserves FLAG loading geometry from current authorized list metadata without hiding the grid on switches', async () => {
    let publish!: (task: { type: string } | null) => void
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/boards/:boardUuid/modules/:moduleUuid',
        component: ModuleWorkspace,
        children: [
          { path: '', component: { template: '<div />' } },
          {
            path: 'tasks/:taskUuid',
            component: defineComponent({
              props: ['embedded'],
              emits: ['loaded'],
              setup(_props, { emit }) { publish = (task) => emit('loaded', task) },
              template: '<div :data-embedded="String(embedded)">Loading task</div>',
            }),
          },
        ],
      }],
    })
    await router.push('/boards/b/modules/m')
    const wrapper = mount({ template: '<RouterView />' }, {
      global: {
        plugins: [router],
        stubs: {
          ModulePage: defineComponent({
            setup(_props, { expose }) {
              expose({ taskTypeFor: (id: string) => ['first', 'second'].includes(id) ? 'FLAG' : null })
            },
            template: '<div>Authorized task grid</div>',
          }),
        },
      },
    })
    await router.push('/boards/b/modules/m/tasks/first')
    await flushPromises()
    // Reserve geometry only: the unresolved reader must not gain a composer.
    expect(wrapper.find('.module-workspace--split').exists()).toBe(true)
    expect(wrapper.get('[data-embedded]').attributes('data-embedded')).toBe('false')
    publish({ type: 'FLAG' })
    await flushPromises()
    await router.push('/boards/b/modules/m/tasks/second')
    await flushPromises()
    expect(wrapper.find('.module-workspace--split').exists()).toBe(true)
    expect(wrapper.get('[data-embedded]').attributes('data-embedded')).toBe('false')
    publish(null) // Actual task denial/error overrides any layout hint.
    await flushPromises()
    expect(wrapper.find('.module-workspace--split').exists()).toBe(false)
    await router.push('/boards/b/modules/other/tasks/first')
    await flushPromises()
    expect(wrapper.find('.module-workspace--split').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each(['FLAG', 'MANUAL', 'INSTANCE'])('uses the split only after an authorized FLAG read (%s)', async (type) => {
    let publish!: (task: { type: string }) => void
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/boards/:boardUuid/modules/:moduleUuid',
        component: ModuleWorkspace,
        children: [{
          path: 'tasks/:taskUuid',
          component: defineComponent({
            props: ['embedded'],
            emits: ['loaded'],
            setup(_props, { emit }) { publish = (task) => emit('loaded', task) },
            template: '<div :data-embedded="String(embedded)">Reader</div>',
          }),
        }],
      }],
    })
    await router.push('/boards/b/modules/m/tasks/t')
    const wrapper = mount({ template: '<RouterView />' }, {
      global: { plugins: [router], stubs: { ModulePage: { template: '<div>Grid</div>' } } },
    })
    await flushPromises()
    // Unknown type on direct URL must not flash a split.
    expect(wrapper.find('.module-workspace--split').exists()).toBe(false)
    publish({ type })
    await flushPromises()
    expect(wrapper.find('.module-workspace--split').exists()).toBe(type === 'FLAG')
    expect(wrapper.get('[data-embedded]').attributes('data-embedded')).toBe(String(type === 'FLAG'))
    wrapper.unmount()
  })

  it('keeps grid state when opening, closing and navigating Back/Forward', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/boards/:boardUuid/modules/:moduleUuid',
        component: ModuleWorkspace,
        children: [
          { path: '', component: { template: '<div />' } },
          { path: 'tasks/:taskUuid', component: { template: '<div>Selected task</div>' } },
        ],
      }],
    })
    await router.push('/boards/b/modules/m')
    await router.isReady()
    const wrapper = mount({ template: '<RouterView />' }, {
      global: {
        plugins: [router],
        stubs: { ModulePage: { template: '<input aria-label="Grid state" />' } },
      },
    })
    await wrapper.get('input').setValue('SQL')
    wrapper.get('.module-workspace__grid').element.scrollTop = 120
    await router.push('/boards/b/modules/m/tasks/t')
    await flushPromises()
    wrapper.get('.module-workspace__grid').element.scrollTop = 250
    expect(wrapper.get('input').element.value).toBe('SQL')
    expect(wrapper.find('.module-workspace--selected').exists()).toBe(true)
    await router.push('/boards/b/modules/m')
    await flushPromises()
    expect(wrapper.get('.module-workspace__grid').element.scrollTop).toBe(120)
    expect(wrapper.get('input').element.value).toBe('SQL')
    router.back()
    await flushPromises()
    expect(wrapper.text()).toContain('Selected task')
    router.forward()
    await flushPromises()
    expect(wrapper.text()).not.toContain('Selected task')
    wrapper.unmount()
  })
})
