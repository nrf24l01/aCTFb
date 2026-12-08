import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EmptyState from './EmptyState.vue'

describe('EmptyState', () => {
  it('renders a semantic heading and the explanation', () => {
    const wrapper = mount(EmptyState, {
      props: { title: 'No tasks in this module', description: 'Add a task to publish it.' },
    })

    const heading = wrapper.get('h2')
    expect(heading.text()).toBe('No tasks in this module')
    expect(wrapper.text()).toContain('Add a task to publish it.')
    wrapper.unmount()
  })

  it('does not render a giant dashed zero-state panel', () => {
    const wrapper = mount(EmptyState, { props: { title: 'No submissions yet' } })
    expect(wrapper.html()).not.toContain('border-dashed')
    expect(wrapper.html()).not.toContain('py-8')
    wrapper.unmount()
  })

  it('renders the optional action only when one is supplied', () => {
    const bare = mount(EmptyState, { props: { title: 'Nothing here' } })
    expect(bare.find('button').exists()).toBe(false)
    bare.unmount()

    const withAction = mount(EmptyState, {
      props: { title: 'Nothing here' },
      slots: { default: '<button type="button">Create one</button>' },
    })
    expect(withAction.get('button').text()).toBe('Create one')
    withAction.unmount()
  })

  it('allows a nested heading level for use inside a section', () => {
    const wrapper = mount(EmptyState, { props: { title: 'No members', headingLevel: 3 } })
    expect(wrapper.find('h2').exists()).toBe(false)
    expect(wrapper.get('h3').text()).toBe('No members')
    wrapper.unmount()
  })
})

describe('EmptyState attribute passthrough', () => {
  it('keeps a consumer class on the root element', () => {
    const wrapper = mount(EmptyState, { props: { title: 'No rows' }, attrs: { class: 'm-3' } })
    expect(wrapper.classes()).toContain('m-3')
    wrapper.unmount()
  })
})
