import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import SubmissionHistory from './SubmissionHistory.vue'
import type { Submission } from '@/shared/types/api'

const response: Submission = {
  uuid: 'own', status: 'PENDING_REVIEW', text: '<script>not executable</script>\nOwn written analysis.',
  files: [], createdAt: '2026-12-10T09:00:00Z', scoreAwarded: null,
}

it('allows authorized manual history to read its own text safely', () => {
  const wrapper = mount(SubmissionHistory, { props: { submissions: [response], showSubmittedText: true } })
  expect(wrapper.find('details').text()).toContain('Own written analysis.')
  expect(wrapper.find('script').exists()).toBe(false)
  expect(wrapper.find('[data-slot="submitted-response"]').classes()).not.toContain('font-mono')
})

it('never renders submission text by default on the flag-history path', () => {
  const wrapper = mount(SubmissionHistory, {
    props: { submissions: [{ ...response, text: 'flag{never-render-this}' }] },
  })
  expect(wrapper.text()).not.toContain('flag{never-render-this}')
  expect(wrapper.find('details').exists()).toBe(false)
})
