import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FormErrorSummary from './FormErrorSummary.vue'

const violations = [
  { field: 'body.email', issue: 'Enter a valid email address.' },
  { field: 'body.password', issue: 'Password is too short.' },
]

describe('FormErrorSummary', () => {
  it('announces the invalid fields once and lists each issue', () => {
    const wrapper = mount(FormErrorSummary, { props: { violations } })

    const summary = wrapper.get('[data-slot="form-error-summary"]')
    expect(summary.attributes('role')).toBe('alert')
    expect(summary.text()).toContain('Check the highlighted fields')
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.text()).toContain('Enter a valid email address.')
    wrapper.unmount()
  })

  it('links only fields the form can resolve to a control', () => {
    const wrapper = mount(FormErrorSummary, {
      props: {
        violations,
        fieldId: (field: string) => (field === 'body.email' ? 'account-email' : undefined),
      },
    })

    const links = wrapper.findAll('a')
    expect(links).toHaveLength(1)
    expect(links[0].attributes('href')).toBe('#account-email')
    expect(wrapper.get('li:last-child').find('a').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders nothing when there are no violations', () => {
    const wrapper = mount(FormErrorSummary, { props: { violations: [] } })
    expect(wrapper.html()).toBe('<!--v-if-->')
    wrapper.unmount()
  })

  it('can take focus after a failed submit', async () => {
    const wrapper = mount(FormErrorSummary, {
      props: { violations, autofocus: true },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('[data-slot="form-error-summary"]').element)
    wrapper.unmount()
  })

  it('focuses the linked control when an entry is activated', async () => {
    const wrapper = mount(
      {
        components: { FormErrorSummary },
        data: () => ({ violations }),
        template: `
          <div>
            <FormErrorSummary :violations="violations" :field-id="() => 'account-email'" />
            <input id="account-email" />
          </div>
        `,
      },
      { attachTo: document.body },
    )

    await wrapper.get('a').trigger('click')
    expect(document.activeElement).toBe(document.getElementById('account-email'))
    wrapper.unmount()
  })
})
