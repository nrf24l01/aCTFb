import { mount } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { h } from 'vue'
import { describe, expect, it } from 'vitest'
import FormField from './FormField.vue'

function mountField(props: Record<string, unknown>) {
  return mount(FormField, {
    props: { label: 'Email', forId: 'email', ...props },
    slots: {
      default: () =>
        h('input', {
          id: 'email',
          // Deliberately pre-set attributes that FormField must not clobber.
          'aria-describedby': 'help-topic',
          'data-consumer': 'kept',
        }),
    },
  })
}

describe('FormField association', () => {
  it('links the hint to the control with aria-describedby', async () => {
    const wrapper = mountField({ hint: 'Use the address you can read.' })
    await flushPromises()

    const control = wrapper.get('input')
    const hintId = wrapper.get('[data-slot="form-field"] p').attributes('id')
    expect(hintId).toBe('email-hint')
    expect(control.attributes('aria-describedby')).toBe('help-topic email-hint')
    expect(wrapper.text()).toContain('Use the address you can read.')
    wrapper.unmount()
  })

  it('keeps the consumer attributes and only appends its own tokens', async () => {
    const wrapper = mountField({ hint: 'Hint' })
    await flushPromises()

    const control = wrapper.get('input')
    expect(control.attributes('data-consumer')).toBe('kept')
    expect(control.attributes('id')).toBe('email')
    wrapper.unmount()
  })

  it('associates a field error and marks the control invalid', async () => {
    const wrapper = mountField({ error: 'Enter a valid email address.' })
    await flushPromises()

    const control = wrapper.get('input')
    expect(control.attributes('aria-describedby')).toBe('help-topic email-error')
    expect(control.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-slot="field-error"]').attributes('id')).toBe('email-error')
    wrapper.unmount()
  })

  it('accepts a server FieldError without echoing its rejected value', async () => {
    const wrapper = mountField({
      error: { field: 'body.email', issue: 'Invalid value', rejectedValue: 'secret@example.test' },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Invalid value')
    expect(wrapper.text()).not.toContain('secret@example.test')
    wrapper.unmount()
  })

  it('hides the hint while an error is shown and restores it afterwards', async () => {
    const wrapper = mountField({ hint: 'Use your work address.', error: 'Invalid value' })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Use your work address.')

    await wrapper.setProps({ error: null })
    await flushPromises()
    expect(wrapper.text()).toContain('Use your work address.')
    const control = wrapper.get('input')
    expect(control.attributes('aria-describedby')).toBe('help-topic email-hint')
    // The invalid state FormField injected is removed again.
    expect(control.attributes('aria-invalid')).toBeUndefined()
    wrapper.unmount()
  })

  it('does not create a second live region for the same field error', async () => {
    const wrapper = mountField({ error: 'Invalid value' })
    await flushPromises()
    expect(wrapper.find('[data-slot="field-error"]').attributes('role')).toBeUndefined()
    expect(wrapper.find('[data-slot="field-error"]').attributes('aria-live')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps the label associated with the control', async () => {
    const wrapper = mountField({})
    expect(wrapper.get('label').attributes('for')).toBe('email')
    wrapper.unmount()
  })
})

describe('FormField repeated updates', () => {
  it('never duplicates its own describedby tokens across updates', async () => {
    const wrapper = mountField({ hint: 'Hint' })
    await flushPromises()

    await wrapper.setProps({ error: 'Invalid value' })
    await flushPromises()
    await wrapper.setProps({ error: 'Still invalid' })
    await flushPromises()
    await wrapper.setProps({ error: null })
    await flushPromises()

    const tokens = (wrapper.get('input').attributes('aria-describedby') || '').split(/\s+/)
    expect(tokens.filter((token) => token === 'email-hint')).toHaveLength(1)
    expect(tokens.filter((token) => token === 'email-error')).toHaveLength(0)
    expect(tokens).toContain('help-topic')
    wrapper.unmount()
  })

  it('associates the control a Select trigger exposes', async () => {
    const wrapper = mount(FormField, {
      props: { label: 'Kind', forId: 'field-kind', hint: 'Choose one.' },
      slots: {
        default: () =>
          h('div', [
            h('input', { type: 'hidden', id: 'field-kind-hidden' }),
            h('button', { id: 'field-kind', role: 'combobox', type: 'button' }, 'Container'),
          ]),
      },
    })
    await flushPromises()

    expect(wrapper.get('[role="combobox"]').attributes('aria-describedby')).toBe('field-kind-hint')
    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined()
    wrapper.unmount()
  })
})
