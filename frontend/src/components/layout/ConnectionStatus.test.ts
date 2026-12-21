import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ConnectionStatus from './ConnectionStatus.vue'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ConnectionStatus', () => {
  it('renders nothing while the browser reports a connection', () => {
    const wrapper = mount(ConnectionStatus, { props: { online: true } })
    expect(wrapper.find('[data-slot="connection-status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a polite hint, not a claim of server outage', () => {
    const wrapper = mount(ConnectionStatus, { props: { online: false } })

    const banner = wrapper.get('[data-slot="connection-status"]')
    expect(banner.attributes('role')).toBe('status')
    expect(wrapper.text()).toContain('You appear to be offline')
    expect(wrapper.text()).toContain('This browser reports no connection')
    wrapper.unmount()
  })

  it('follows the browser online/offline events and cleans up its listeners', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const wrapper = mount(ConnectionStatus, { attachTo: document.body })
    expect(wrapper.find('[data-slot="connection-status"]').exists()).toBe(false)

    online.mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-slot="connection-status"]').exists()).toBe(true)

    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-slot="connection-status"]').exists()).toBe(false)

    const remove = vi.spyOn(window, 'removeEventListener')
    wrapper.unmount()
    expect(remove).toHaveBeenCalledWith('offline', expect.any(Function))
    expect(remove).toHaveBeenCalledWith('online', expect.any(Function))
    remove.mockRestore()
    online.mockRestore()
  })

  it('performs no request of its own', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(ConnectionStatus, { props: { online: false } })
    expect(fetchMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('ConnectionStatus localization', () => {
  afterEach(async () => {
    const { setLocale } = await import('@/shared/i18n')
    setLocale('en')
  })

  it('retranslates the offline hint when the locale changes in place', async () => {
    const { setLocale } = await import('@/shared/i18n')
    const wrapper = mount(ConnectionStatus, { props: { online: false } })
    expect(wrapper.text()).toContain('You appear to be offline')

    setLocale('ru')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Похоже, подключение отсутствует')

    setLocale('en')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('You appear to be offline')
    wrapper.unmount()
  })
})
