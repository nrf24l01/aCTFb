import { readFileSync } from 'node:fs'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SubmissionDock from '@/features/boards/components/challenge/SubmissionDock.vue'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type { Submission, Task } from '@/shared/types/api'

const submitTask = vi.fn()

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    submitTask: (...args: unknown[]) => submitTask(...args),
  },
}))

const task: Task = {
  uuid: 'task-1',
  moduleUuid: 'module-1',
  type: 'FLAG',
  title: 'Warm up',
  category: 'web',
  points: 100,
  status: 'AVAILABLE',
  solved: false,
  solvesCount: 0,
  instanceRequired: false,
  description: 'Find the flag.',
  attachments: [],
  submission: {
    mode: 'TEXT',
    checker: 'AUTOMATIC',
    text: { required: true, minLength: 1, maxLength: 1_000_000 },
    files: null,
  },
  instance: { required: false, status: 'NOT_CREATED', canStart: false },
}

function accepted(scoreAwarded: number | null = 100, firstBlood = false): Submission {
  return {
    uuid: 'submission-1',
    status: 'ACCEPTED',
    text: null,
    files: [],
    scoreAwarded,
    firstBlood,
    createdAt: '2026-01-01T00:00:00Z',
  }
}

function rejected(): Submission {
  return {
    uuid: 'submission-2',
    status: 'REJECTED',
    text: null,
    files: [],
    scoreAwarded: null,
    message: 'That flag is not correct',
    createdAt: '2026-01-01T00:00:00Z',
  }
}

function mountDock(props: Record<string, unknown> = {}) {
  return mount(SubmissionDock, { props: { boardUuid: 'board-1', moduleUuid: 'module-1', task, ...props } })
}

describe('SubmissionDock V4 release fixes (RF02 reconciliation)', () => {
  it('clears the stale network failure once the authoritative read says solved', async () => {
    submitTask.mockRejectedValueOnce(new NetworkError())
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{lost}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('Network error')

    // The parent reconciles: the task is authoritatively solved (another tab
    // or the lost request actually landed). Stale operational state must go.
    await wrapper.setProps({ task: { ...task, status: 'SOLVED', solved: true } })
    await flushPromises()

    expect(wrapper.text()).toContain('Solved')
    expect(wrapper.text()).not.toContain('Network error')
    expect(wrapper.find('form').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a late failed response after the authoritative read resolved solved', async () => {
    let rejectLate!: (error: unknown) => void
    submitTask.mockReturnValueOnce(new Promise((_, reject) => { rejectLate = reject }))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{in-flight}')
    await wrapper.get('form').trigger('submit')
    // The parent reconciles first: the task is authoritatively solved.
    await wrapper.setProps({ task: { ...task, status: 'SOLVED', solved: true } })
    // The older transport attempt then fails late.
    rejectLate(new ApiError(500, {
      code: 'INTERNAL_ERROR', message: 'Boom', traceId: 'trace-late',
      timestamp: '2026-01-01T00:00:00Z', path: '/api/v2/boards/b/modules/m/tasks/t/submissions',
    }))
    await flushPromises()

    expect(wrapper.text()).toContain('Solved')
    expect(wrapper.text()).not.toContain('Submission failed')
    expect(wrapper.text()).not.toContain('Incorrect flag')
    wrapper.unmount()
  })

  it('ambiguous transport keeps the unknown outcome until reconciliation resolves it', async () => {
    submitTask.mockRejectedValueOnce(new NetworkError())
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{unknown}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('reconcile')).toHaveLength(1)
    // The entered answer is restored for correction while the outcome is unknown.
    expect((wrapper.get('#task-flag').element as HTMLInputElement).value).toBe('flag{unknown}')
    expect(wrapper.text()).toContain('Network error')
    // No authoritative resolution yet: the retry offer persists.
    expect(wrapper.text()).toContain('Retry same submission')

    // Reconciliation resolves solved: unknown outcome and retry disappear.
    await wrapper.setProps({ task: { ...task, status: 'SOLVED', solved: true } })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Network error')
    expect(wrapper.text()).not.toContain('Retry same submission')
    wrapper.unmount()
  })
})

function readDockSource(): string {
  return readFileSync('src/features/boards/components/challenge/SubmissionDock.vue', 'utf8')
}

function findButton(wrapper: ReturnType<typeof mountDock>, text: string) {
  const button = wrapper.findAll('button').find((item) => item.text().includes(text))
  if (!button) throw new Error(`Button not found: ${text}`)
  return button
}

beforeEach(() => {
  submitTask.mockReset()
})

describe('SubmissionDock structure', () => {
  it('is one docked surface with a single Submit flag heading and flag icon', () => {
    const wrapper = mountDock()
    const dock = wrapper.get('[data-slot="submission-dock"]')
    expect(dock.find('svg').exists()).toBe(true)
    expect(dock.findAll('h2')).toHaveLength(1)
    expect(dock.get('h2').text()).toBe('Submit flag')
    wrapper.unmount()
  })

  it('keeps a 44px monospace input without a visible Flag label or constant limit hint', () => {
    const wrapper = mountDock()
    const input = wrapper.get('#task-flag')
    expect(input.classes()).toContain('dock-input')
    expect(wrapper.text()).not.toContain('1–1000000 characters')
    expect(wrapper.text()).not.toContain('1000000 characters')
    expect(input.attributes('maxlength')).toBe('1000000')
    // The accessible name exists without a visible repeated "FLAG" micro-label.
    expect(input.attributes('aria-label')).toBe('Flag')
    expect(wrapper.find('label[for="task-flag"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('styles the dock from the semantic tokens with a top separator and 20–24px padding', () => {
    const source = readDockSource()
    expect(source).toMatch(/\.submission-dock \{[^}]*border-top: 1px solid var\(--submission-dock-border\);/)
    expect(source).toMatch(/\.submission-dock \{[^}]*background-color: var\(--submission-dock-bg\);/)
    expect(source).toMatch(/\.dock-input \{[^}]*height: 2\.75rem;/)
    expect(source).toMatch(/\.dock-input \{[^}]*font-family: var\(--font-mono\);/)
    expect(source).toMatch(/padding: 1\.25rem;/)
    expect(source).toMatch(/@media \(min-width: 640px\)[\s\S]*padding: 1\.5rem;/)
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,6}/)
  })

  it('collapses submission history behind one compact disclosure', () => {
    const wrapper = mountDock({
      submissions: [rejected(), accepted(60)],
      historyLoading: false,
    })
    const history = wrapper.get('[data-slot="dock-history"]')
    expect(history.get('summary').text()).toContain('Your submissions')
    expect(history.get('summary').text()).toContain('2')
    // FLAG text is never rendered in history.
    expect(history.text()).not.toContain('That flag is not correct')
    expect(history.text()).toContain('Rejected')
    expect(history.text()).toContain('60')
    wrapper.unmount()
  })
})

describe('SubmissionDock lifecycle', () => {
  it('idle: offers the composer for an eligible unsolved task', () => {
    const wrapper = mountDock()
    expect(wrapper.find('form').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Incorrect')
    wrapper.unmount()
  })

  it('invalid input: inline error only, no network call', async () => {
    const wrapper = mountDock()
    await wrapper.get('form').trigger('submit')
    expect(submitTask).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Enter a flag before submitting.')
    wrapper.unmount()
  })

  it('submitting: disabled composer while the request is in flight', async () => {
    submitTask.mockReturnValueOnce(new Promise(() => {}))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{slow}')
    await wrapper.get('form').trigger('submit')
    expect(findButton(wrapper, 'Submitting…').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('incorrect answer: inline verdict below the composer, no toast/banner duplication', async () => {
    submitTask.mockResolvedValueOnce(rejected())
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{wrong}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Incorrect flag. Try again.')
    expect(wrapper.text()).not.toContain('That flag is not correct')
    // Exactly one verdict surface, inside the dock, with role=status.
    expect(wrapper.findAll('[data-slot="dock-verdict"]')).toHaveLength(1)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text().match(/Incorrect flag/g)).toHaveLength(1)
    // Retry uses a new key after a definitive verdict.
    await wrapper.get('#task-flag').setValue('flag{right}')
    submitTask.mockResolvedValueOnce(accepted())
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(submitTask).toHaveBeenCalledTimes(2)
    expect(submitTask.mock.calls[0][3]).not.toBe(submitTask.mock.calls[1][3])
    wrapper.unmount()
  })

  it('accepted: replaces the composer with the authoritative awarded points', async () => {
    submitTask.mockResolvedValueOnce(accepted(40))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{partial}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.get('[data-slot="solve-result"]').text()).toContain('Flag accepted')
    expect(wrapper.get('[data-slot="solve-delta"]').text()).toBe('+40')
    expect(wrapper.text()).not.toContain('+100')
    expect(wrapper.text()).not.toContain('flag{partial}')
    wrapper.unmount()
  })

  it('accepted without an awarded score omits the points suffix', async () => {
    submitTask.mockResolvedValueOnce(accepted(null))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{no-score}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-slot="solve-result"]').text()).toContain('Flag accepted')
    expect(wrapper.find('[data-slot="solve-delta"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('accepted with First Blood: gold achievement line distinct from plain acceptance', async () => {
    submitTask.mockResolvedValueOnce(accepted(100, true))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{first}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('First Blood')
    const fb = wrapper.get('[data-slot="solve-first-blood"]')
    expect(fb.find('svg').exists()).toBe(true)
    expect(wrapper.get('[data-slot="solve-result"]').classes()).toContain('solve-result--first-blood')
    expect(wrapper.findAll('[data-slot="solve-first-blood"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('already solved: reconciles through the parent instead of stacking a fake verdict', async () => {
    submitTask.mockRejectedValueOnce(
      new ApiError(409, {
        code: 'TASK_ALREADY_SOLVED',
        message: 'Task has already been solved',
        traceId: 'trace-solved',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards/b/modules/m/tasks/t/submissions',
      }),
    )
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{late}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('submitted')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('flag{late}')
    // No unsafe retry offer: the reconciliation is the response.
    expect(wrapper.text()).not.toContain('Retry same submission')
    wrapper.unmount()
  })

  it('rate limited: inline with the server window, entered value preserved', async () => {
    submitTask.mockRejectedValueOnce(
      new ApiError(429, {
        code: 'RATE_LIMITED',
        message: 'Too many attempts',
        traceId: 'trace-rl',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards/b/modules/m/tasks/t/submissions',
      }, { retryAfterSeconds: 30 }),
    )
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{rl}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Too many attempts')
    expect(wrapper.text()).toContain('30 seconds')
    expect((wrapper.get('#task-flag').element as HTMLInputElement).value).toBe('flag{rl}')
    expect(wrapper.text().match(/Too many attempts/g)).toHaveLength(1)
    wrapper.unmount()
  })

  it('network failure: retry reuses the same idempotency key and payload', async () => {
    submitTask.mockRejectedValueOnce(new NetworkError())
    submitTask.mockResolvedValueOnce(accepted())
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{retry-me}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(submitTask).toHaveBeenCalledTimes(1)
    const firstKey = submitTask.mock.calls[0][3]
    const firstText = submitTask.mock.calls[0][4]
    expect(wrapper.text()).toContain('Network error')

    await findButton(wrapper, 'Retry same submission').trigger('click')
    await flushPromises()

    expect(submitTask).toHaveBeenCalledTimes(2)
    expect(submitTask.mock.calls[1][3]).toBe(firstKey)
    expect(submitTask.mock.calls[1][4]).toBe(firstText)
    wrapper.unmount()
  })

  it('unknown outcome: asks the parent to reconcile before the retry is offered', async () => {
    submitTask.mockRejectedValueOnce(new NetworkError())
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{lost-response}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('reconcile')).toHaveLength(1)
    wrapper.unmount()
  })

  it('server failure: one inline failure surface, no duplicate announcements', async () => {
    submitTask.mockRejectedValueOnce(
      new ApiError(500, {
        code: 'INTERNAL_ERROR',
        message: 'Boom',
        traceId: 'trace-500',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards/b/modules/m/tasks/t/submissions',
      }),
    )
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{boom}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Submission failed')
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('unavailable: locked task shows the state without a composer', () => {
    const wrapper = mountDock({ task: { ...task, status: 'LOCKED' } })
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).toContain('not available')
    wrapper.unmount()
  })

  it('server validation rejection preserves the editable value without echoing it', async () => {
    submitTask.mockRejectedValueOnce(
      new ApiError(422, {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        traceId: 'trace-field',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards/b/modules/m/tasks/t/submissions',
        fieldErrors: [{ field: 'body.text', issue: 'Flag exceeds the server limit', code: 'OUT_OF_RANGE' }],
      }),
    )
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{too-long}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Flag exceeds the server limit')
    expect(wrapper.text()).not.toContain('flag{too-long}')
    expect((wrapper.get('#task-flag').element as HTMLInputElement).value).toBe('flag{too-long}')
    wrapper.unmount()
  })

  it('declared bounds surface a hint; default bounds print none', () => {
    const bounded = mountDock({
      task: {
        ...task,
        submission: { mode: 'TEXT', checker: 'AUTOMATIC', text: { required: true, minLength: 5, maxLength: 200 }, files: null },
      },
    })
    expect(bounded.text()).toContain('5–200 characters.')
    bounded.unmount()

    const unbounded = mountDock()
    expect(unbounded.text()).not.toContain('characters.')
    unbounded.unmount()
  })

  it('solved task reads the concise state without stacking outcomes', () => {
    const wrapper = mountDock({ task: { ...task, status: 'SOLVED', solved: true } })
    expect(wrapper.text()).toContain('Solved')
    expect(wrapper.text()).not.toContain('Already solved')
    expect(wrapper.find('form').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps one Accepted line after the parent reloads the task', async () => {
    submitTask.mockResolvedValueOnce(accepted(100))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{accepted}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.setProps({ task: { ...task, status: 'SOLVED', solved: true } })
    await flushPromises()

    expect(wrapper.get('[data-slot="solve-result"]').text()).toContain('Flag accepted')
    expect(wrapper.text().match(/Flag accepted/g)).toHaveLength(1)
    wrapper.unmount()
  })

  it('success ink is the semantic token, never the brand colour', async () => {
    submitTask.mockResolvedValueOnce(accepted(100))
    const wrapper = mountDock()
    await wrapper.get('#task-flag').setValue('flag{semantic}')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    // The accepted state is the §7 strip; it uses the semantic success token
    // (ring/check spark colour), never the brand colour.
    const strip = wrapper.get('[data-slot="solve-result"]')
    expect(strip.exists()).toBe(true)
    expect(wrapper.html()).not.toContain('text-pine')
    wrapper.unmount()
  })

  it('never submits while an IME composition is open (Enter commits text, not the form)', async () => {
    const wrapper = mount(SubmissionDock, {
      props: { boardUuid: 'board-1', moduleUuid: 'module-1', task },
    })
    const input = wrapper.get('input[name="flag"]')
    await input.setValue('actfb{半角')
    await input.trigger('compositionstart')
    await wrapper.get('form').trigger('submit')
    expect(submitTask).not.toHaveBeenCalled()
    await input.trigger('compositionend')
    await wrapper.get('form').trigger('submit')
    expect(submitTask).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('disables OS text helpers on the flag input (autocorrect, autocapitalize, spellcheck, autocomplete)', () => {
    const wrapper = mount(SubmissionDock, {
      props: { boardUuid: 'board-1', moduleUuid: 'module-1', task },
    })
    const input = wrapper.get('input[name="flag"]')
    expect(input.attributes('autocorrect')).toBe('off')
    expect(input.attributes('autocapitalize')).toBe('none')
    expect(input.attributes('spellcheck')).toBe('false')
    expect(input.attributes('autocomplete')).toBe('off')
    wrapper.unmount()
  })
})
