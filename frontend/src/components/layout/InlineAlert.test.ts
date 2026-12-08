import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import InlineAlert from './InlineAlert.vue'

describe('InlineAlert', () => {
  it('renders a polite status by default with semantic tokens', () => {
    const wrapper = mount(InlineAlert, {
      props: { tone: 'attention', title: 'Showing data from 14:32' },
      slots: { default: 'The latest refresh failed.' },
    })

    const alert = wrapper.get('[data-slot="inline-alert"]')
    expect(alert.attributes('role')).toBe('status')
    expect(alert.attributes('aria-live')).toBe('polite')
    expect(wrapper.html()).toContain('--status-attention-ink')
    expect(wrapper.text()).toContain('The latest refresh failed.')
    wrapper.unmount()
  })

  it('uses role=alert only for an urgent failure', () => {
    const wrapper = mount(InlineAlert, {
      props: { tone: 'error', title: 'Could not save', live: 'alert' },
    })
    const alert = wrapper.get('[data-slot="inline-alert"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.attributes('aria-live')).toBe('alert')
    expect(wrapper.html()).toContain('--status-error-ink')
    wrapper.unmount()
  })

  it('can opt out of live announcements for static text', () => {
    const wrapper = mount(InlineAlert, { props: { title: 'Read-only', live: 'off' } })
    const alert = wrapper.get('[data-slot="inline-alert"]')
    expect(alert.attributes('role')).toBeUndefined()
    expect(alert.attributes('aria-live')).toBeUndefined()
    wrapper.unmount()
  })

  it('uses the success tone for a confirmed result', () => {
    const wrapper = mount(InlineAlert, { props: { tone: 'success', title: 'Published' } })
    expect(wrapper.html()).toContain('--status-success-ink')
    expect(wrapper.html()).not.toContain('--status-error-ink')
    wrapper.unmount()
  })
})
