import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import PageContainer from './PageContainer.vue'

it.each(['default', 'bounded', 'fluid'] as const)('uses the %s content width deliberately', (mode) => {
  const props: { fluid?: boolean; bounded?: boolean } =
    mode === 'fluid' ? { fluid: true } : mode === 'bounded' ? { bounded: true } : {}
  const wrapper = mount(PageContainer, { props })
  expect(wrapper.classes()).toContain(
    mode === 'fluid' ? 'max-w-none' : mode === 'bounded' ? 'max-w-6xl' : 'max-w-[1600px]',
  )
  if (mode === 'fluid') expect(wrapper.classes()).not.toContain('max-w-[1600px]')
})
