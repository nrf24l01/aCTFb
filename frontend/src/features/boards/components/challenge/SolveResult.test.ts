import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SolveResult from '@/features/boards/components/challenge/SolveResult.vue'

describe('SolveResult (§7 accepted strip)', () => {
  it('shows the result text immediately with the real awarded delta', () => {
    const wrapper = mount(SolveResult, { props: { points: 200, firstBlood: false } })
    const strip = wrapper.get('[data-slot="solve-result"]')
    expect(strip.text()).toContain('Flag accepted')
    expect(strip.get('[data-slot="solve-delta"]').text()).toBe('+200')
    wrapper.unmount()
  })

  it('omits the delta when points are unknown and shows zero honestly', () => {
    const unknown = mount(SolveResult, { props: { points: null, firstBlood: false } })
    expect(unknown.find('[data-slot="solve-delta"]').exists()).toBe(false)
    unknown.unmount()

    const zero = mount(SolveResult, { props: { points: 0, firstBlood: false } })
    expect(zero.get('[data-slot="solve-delta"]').text()).toBe('+0')
    zero.unmount()
  })

  it('renders one gold First Blood variant with the droplet and 32 sparks', () => {
    const wrapper = mount(SolveResult, { props: { points: 200, firstBlood: true } })
    expect(wrapper.get('[data-slot="solve-first-blood"]').text()).toContain('First Blood')
    expect(wrapper.classes()).toContain('solve-result--first-blood')
    expect(wrapper.findAll('.solve-result__spark')).toHaveLength(32)
    wrapper.unmount()
  })

  it('uses 18 sparks for an ordinary acceptance and hides decoration from assistive tech', () => {
    const wrapper = mount(SolveResult, { props: { points: 100, firstBlood: false } })
    expect(wrapper.findAll('.solve-result__spark')).toHaveLength(18)
    expect(wrapper.get('.solve-result__sparks').attributes('aria-hidden')).toBe('true')
    // Exactly one polite announcement surface owns the result.
    expect(wrapper.get('[data-slot="solve-result"]').attributes('role')).toBe('status')
    wrapper.unmount()
  })
})
