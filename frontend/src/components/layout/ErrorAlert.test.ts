import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '@/shared/api/errors'
import ErrorAlert from './ErrorAlert.vue'

function apiError(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return new ApiError(status, {
    code,
    message,
    traceId: '',
    timestamp: '2026-12-01T10:00:00Z',
    path: '/api/v2/x',
    ...extra,
  })
}

function abortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

describe('ErrorAlert', () => {
  it('renders a localized message and a real trace reference', () => {
    const wrapper = mount(ErrorAlert, {
      props: {
        error: apiError(409, 'SUBMISSION_ALREADY_REVIEWED', 'Submission already reviewed', {
          traceId: 'trace-1',
        }),
        title: 'Review failed',
      },
    })

    expect(wrapper.text()).toContain('Review failed')
    // Server prose is never echoed; the code-driven catalog copy is used.
    expect(wrapper.text()).not.toContain('Submission already reviewed')
    expect(wrapper.text()).toContain('Something went wrong. Try again.')
    expect(wrapper.text()).toContain('Reference: trace-1')
    wrapper.unmount()
  })

  it('renders nothing for a cancelled request', () => {
    const wrapper = mount(ErrorAlert, { props: { error: abortError(), title: 'Save failed' } })
    expect(wrapper.html()).toBe('<!--v-if-->')
    expect(wrapper.text()).toBe('')
    wrapper.unmount()
  })

  it('uses semantic status tokens instead of a hardcoded palette', () => {
    const wrapper = mount(ErrorAlert, {
      props: { error: apiError(500, 'INTERNAL_ERROR', ''), title: 'Load failed' },
    })
    const html = wrapper.html()
    expect(html).toContain('--status-error-ink')
    expect(html).not.toContain('text-love')
    expect(html).not.toContain('bg-black')
    wrapper.unmount()
  })

  it('uses the attention tone for a transient network failure', () => {
    const wrapper = mount(ErrorAlert, { props: { error: new NetworkError(), title: 'Load failed' } })
    expect(wrapper.html()).toContain('--status-attention-ink')
    expect(wrapper.text()).toContain('Network error. Check your connection and try again.')
    wrapper.unmount()
  })

  it('never echoes an unsafe server message or a hostile trace id', () => {
    const wrapper = mount(ErrorAlert, {
      props: {
        error: apiError(500, 'INTERNAL_ERROR', 'pq: syntax error at or near "SELECT"', {
          traceId: '<script>alert(1)</script>',
        }),
        title: 'Load failed',
        context: 'load the board',
      },
    })
    const text = wrapper.text()
    expect(text).not.toContain('SELECT')
    expect(text).not.toContain('<script>')
    expect(text).toContain('Something went wrong. Try again.')
    expect(text).not.toContain('Reference:')
    wrapper.unmount()
  })

  it('states a real Retry-After wait for a rate limit', () => {
    const error = new ApiError(
      429,
      { code: 'RATE_LIMITED', message: '', traceId: '', timestamp: '', path: '' },
      { retryAfterSeconds: 20 },
    )
    const wrapper = mount(ErrorAlert, { props: { error, title: 'Too many attempts' } })
    expect(wrapper.text()).toContain('Too many attempts')
    expect(wrapper.text()).toContain('20 seconds')
    wrapper.unmount()
  })

  it('announces a real failure assertively and a permission state politely', () => {
    const failure = mount(ErrorAlert, {
      props: { error: apiError(500, 'INTERNAL_ERROR', ''), title: 'Load failed' },
    })
    expect(failure.get('[data-feedback-kind]').attributes('role')).toBe('alert')
    failure.unmount()

    const forbidden = mount(ErrorAlert, {
      props: { error: apiError(403, 'FORBIDDEN', ''), title: 'Not permitted' },
    })
    const alert = forbidden.get('[data-feedback-kind]')
    expect(alert.attributes('role')).toBe('status')
    expect(alert.attributes('aria-live')).toBe('polite')
    forbidden.unmount()
  })

  it('keeps a slot for a local retry action', () => {
    const wrapper = mount(ErrorAlert, {
      props: { error: new NetworkError(), title: 'Load failed' },
      slots: { default: '<button type="button">Retry</button>' },
    })
    expect(wrapper.get('button').text()).toBe('Retry')
    wrapper.unmount()
  })
})
