import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReviewSubmissionsPanel from '@/features/boards/components/ReviewSubmissionsPanel.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { filesApi } from '@/features/files/api'
import { ApiError } from '@/shared/api/errors'
import type { AdminSubmission, ModuleListItem } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '22222222-2222-4222-8222-222222222222'
const siblingModuleUuid = '33333333-3333-4333-8333-333333333333'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    listAdminSubmissions: vi.fn(),
    getSubmission: vi.fn(),
    reviewSubmission: vi.fn(),
    getTask: vi.fn(),
  },
}))

vi.mock('@/features/files/api', () => ({
  filesApi: {
    adminDownloadSubmissionFile: vi.fn(),
  },
}))

const listAdminSubmissions = vi.mocked(boardsApi.listAdminSubmissions)
const getSubmission = vi.mocked(boardsApi.getSubmission)
const reviewSubmission = vi.mocked(boardsApi.reviewSubmission)
const adminDownloadSubmissionFile = vi.mocked(filesApi.adminDownloadSubmissionFile)

const modules: ModuleListItem[] = [
  {
    uuid: moduleUuid,
    boardUuid,
    name: 'Manual review',
    type: 'TASKS',
    allowedTaskTypes: ['MANUAL'],
    status: 'ACTIVE',
    audienceUuids: [],
    order: 0,
    preview: false,
    canParticipate: false,
  },
  {
    uuid: siblingModuleUuid,
    boardUuid,
    name: 'Sibling module',
    type: 'TASKS',
    allowedTaskTypes: ['MANUAL'],
    status: 'ACTIVE',
    audienceUuids: [],
    order: 1,
    preview: false,
    canParticipate: false,
  },
]

function submission(overrides: Partial<AdminSubmission> = {}): AdminSubmission {
  return {
    uuid: '44444444-4444-4444-8444-444444444444',
    status: 'PENDING_REVIEW',
    text: 'The full written answer.',
    files: [
      {
        uuid: '55555555-5555-4555-8555-555555555555',
        filename: 'report.pdf',
        contentType: 'application/pdf',
        size: 2048,
        sha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      },
    ],
    scoreAwarded: null,
    createdAt: '2026-01-02T03:04:05Z',
    reviewedAt: null,
    message: null,
    resourceType: 'TASK',
    boardUuid,
    moduleUuid,
    taskUuid: '66666666-6666-4666-8666-666666666666',
    subject: { type: 'USER', uuid: '77777777-7777-4777-8777-777777777777', name: 'learner-one' },
    ...overrides,
  }
}

const boardWideReview = {
  boardUuid,
  roles: ['reviewer' as const],
  permissions: ['board.read', 'module.submissions.read', 'module.submissions.review'] as never,
  modules: [],
}

const moduleScopedReview = {
  boardUuid,
  roles: ['reviewer' as const],
  permissions: ['board.read', 'module.submissions.read'] as never,
  modules: [
    {
      moduleUuid,
      roles: ['reviewer' as const],
      permissions: ['module.submissions.read', 'module.submissions.review'] as never,
    },
  ],
}

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(ReviewSubmissionsPanel, {
    props: {
      boardUuid,
      modules,
      permissions: boardWideReview,
      canReview: true,
      ...props,
    },
    attachTo: document.body,
  })
}

async function mountLoaded() {
  const wrapper = mountPanel()
  await flushPromises()
  return wrapper
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text,
  )
}

function confirmReview() {
  const form = document.querySelector('form')
  expect(form, 'missing review form').not.toBeNull()
  form!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
}

async function openFirstSubmission() {
  const queueButton = document.querySelector<HTMLButtonElement>('.review-queue-item')
  expect(queueButton, 'missing queue item').not.toBeNull()
  queueButton!.dispatchEvent(new Event('click', { bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  listAdminSubmissions.mockReset()
  getSubmission.mockReset()
  vi.mocked(boardsApi.getTask).mockReset().mockResolvedValue({ title: 'Authorized report task' } as Awaited<ReturnType<typeof boardsApi.getTask>>)
  reviewSubmission.mockReset()
  adminDownloadSubmissionFile.mockReset()

  listAdminSubmissions.mockResolvedValue({ items: [submission()], total: 1, limit: 100, offset: 0 })
  getSubmission.mockResolvedValue(submission())
  reviewSubmission.mockResolvedValue(
    submission({
      status: 'ACCEPTED',
      scoreAwarded: 120,
      reviewedAt: '2026-01-02T04:00:00Z',
      message: 'Looks good',
    }),
  )
  adminDownloadSubmissionFile.mockResolvedValue({
    url: 'https://files.example.test/signed',
    expiresAt: '2026-01-02T04:05:00Z',
  })
  vi.spyOn(window, 'open').mockImplementation(() => null)
})

it('does not claim the whole queue is empty when one submission source failed', async () => {
  listAdminSubmissions.mockImplementation(async (_board, query) => {
    if (query?.resourceType === 'PENTEST') throw new ApiError(503, {
      code: 'DEPENDENCY_UNAVAILABLE', message: '', timestamp: '', path: '', traceId: '',
    })
    return { items: [], total: 0, limit: 100, offset: 0 }
  })
  const wrapper = await mountLoaded()
  expect(wrapper.text()).toContain('Some submissions could not be loaded')
  expect(wrapper.text()).not.toContain('Nothing in this queue')
  expect(wrapper.text()).toContain('Retry')
  wrapper.unmount()
})

it('presents written evidence as prose without internal architecture copy', async () => {
  const wrapper = await mountLoaded()
  await openFirstSubmission()
  const evidence = wrapper.findAll('div').find((node) =>
    node.element.textContent?.trim() === 'The full written answer.',
  )
  expect(evidence).toBeDefined()
  expect(evidence!.classes()).not.toContain('font-mono')
  expect(wrapper.text()).not.toContain('panel never sends a score')
  expect(wrapper.text()).not.toContain('never proxies or caches')
  expect(wrapper.text()).toContain('Authorized report task')
  expect(wrapper.text()).not.toContain('task 66666666')
  wrapper.unmount()
})

it('offers bounded load-more reads for each real submission source', async () => {
  listAdminSubmissions.mockImplementation(async (_board, query) => {
    if (query?.resourceType === 'PENTEST') return { items: [], total: 0, limit: 100, offset: 0 }
    if (query?.offset) return { items: [submission({ uuid: 'last-submission', subject: { type: 'USER', uuid: 'last-user', name: 'last-learner' } })], total: 101, limit: 100, offset: 100 }
    return { items: Array.from({ length: 100 }, (_, i) => submission({ uuid: `s-${i}` })), total: 101, limit: 100, offset: 0 }
  })
  const wrapper = await mountLoaded()
  expect(wrapper.text()).toContain('Load more submissions')
  buttonByText('Load more submissions')!.click()
  await flushPromises()
  expect(wrapper.text()).toContain('last-learner')
  expect(listAdminSubmissions).toHaveBeenCalledWith(boardUuid, expect.objectContaining({ resourceType: 'TASK', limit: 100, offset: 100 }))
  expect(wrapper.text()).not.toContain('Load more submissions')
  wrapper.unmount()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ReviewSubmissionsPanel queue', () => {
  it('loads a pending review queue and offers no verdict before the answer is read', async () => {
    const wrapper = await mountLoaded()

    const calls = listAdminSubmissions.mock.calls.map((call) => call[1])
    expect(calls.every((query) => query?.status === 'PENDING_REVIEW')).toBe(true)
    expect(calls.map((query) => query?.resourceType).sort()).toEqual(['PENTEST', 'TASK'])

    expect(document.body.textContent).toContain('learner-one')
    expect(document.body.textContent).toContain('Manual review')
    expect(buttonByText('Accept…')).toBeUndefined()
    expect(buttonByText('Reject…')).toBeUndefined()
    expect(getSubmission).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows a coherent empty queue', async () => {
    listAdminSubmissions.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Nothing in this queue')
    wrapper.unmount()
  })
})

describe('ReviewSubmissionsPanel evidence and verdict', () => {
  it('reads the authorized evidence and only then offers a decision', async () => {
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    expect(getSubmission).toHaveBeenCalledWith(boardUuid, submission().uuid)
    expect(document.body.textContent).toContain('The full written answer.')
    expect(document.body.textContent).toContain('report.pdf')
    expect(document.body.textContent).toContain('application/pdf')
    expect(buttonByText('Accept…')).toBeDefined()
    expect(buttonByText('Reject…')).toBeDefined()
    wrapper.unmount()
  })

  it('blocks the verdict workflow when the evidence read fails', async () => {
    getSubmission.mockRejectedValue(new Error('forbidden'))
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    expect(document.body.textContent).toContain('Could not read the submission evidence')
    expect(document.body.textContent).toContain('stay hidden until the authorized evidence read succeeds')
    expect(buttonByText('Accept…')).toBeUndefined()
    expect(buttonByText('Reject…')).toBeUndefined()
    wrapper.unmount()
  })

  it('confirms before deciding and applies only the server response', async () => {
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    buttonByText('Accept…')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).toContain('Accept this submission?')
    expect(reviewSubmission).not.toHaveBeenCalled()

    const message = document.getElementById('review-message') as HTMLTextAreaElement
    message.value = 'Looks good'
    message.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    confirmReview()
    await flushPromises()

    expect(reviewSubmission).toHaveBeenCalledTimes(1)
    const [calledBoard, calledUuid, key, body] = reviewSubmission.mock.calls[0]
    expect(calledBoard).toBe(boardUuid)
    expect(calledUuid).toBe(submission().uuid)
    expect(key).toEqual(expect.any(String))
    expect(body).toEqual({ decision: 'ACCEPT', message: 'Looks good' })

    // The award shown comes from the server response, never client optimism.
    expect(document.body.textContent).toContain('Accepted by the server')
    expect(document.body.textContent).toContain('120 points awarded')
    // The queue was refreshed from the server after the decision.
    expect(listAdminSubmissions.mock.calls.length).toBeGreaterThan(2)
    wrapper.unmount()
  })

  it('reports a concurrent review as a conflict and re-reads the real state', async () => {
    reviewSubmission.mockRejectedValue(
      new ApiError(409, {
        code: 'SUBMISSION_ALREADY_REVIEWED',
        message: 'Submission already reviewed',
        traceId: 'trace-1',
        timestamp: '2026-01-02T04:00:00Z',
        path: '/api/v2/admin/boards/x/submissions/y/review',
        fieldErrors: [],
      }),
    )
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    getSubmission.mockResolvedValue(
      submission({ status: 'ACCEPTED', scoreAwarded: 120, message: 'Already accepted' }),
    )

    buttonByText('Accept…')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    confirmReview()
    await flushPromises()

    // Server prose is not echoed; the localized fallback plus the real
    // reference identify the conflict.
    expect(document.body.textContent).toContain('Something went wrong. Try again.')
    expect(document.body.textContent).toContain('trace-1')
    // The re-read evidence shows the real post-conflict state, not a guess.
    expect(document.body.textContent).toContain('Already accepted')
    expect(document.body.textContent).toContain('120 points')
    expect(buttonByText('Accept…')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps a failed review visible and retryable', async () => {
    reviewSubmission.mockRejectedValue(new Error('server refused'))
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    buttonByText('Reject…')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    confirmReview()
    await flushPromises()

    expect(document.body.textContent).toContain('Review failed')
    expect(document.body.textContent).not.toContain('Rejected by the server')
    expect(buttonByText('Accept…')).toBeDefined()
    wrapper.unmount()
  })

  it('refuses a verdict outside the module-scoped review permission', async () => {
    getSubmission.mockResolvedValue(submission({ moduleUuid: siblingModuleUuid }))
    listAdminSubmissions.mockResolvedValue({
      items: [submission({ moduleUuid: siblingModuleUuid })],
      total: 1,
      limit: 100,
      offset: 0,
    })
    const wrapper = mountPanel({ permissions: moduleScopedReview })
    await flushPromises()
    await openFirstSubmission()

    expect(document.body.textContent).toContain('but not decide it')
    expect(buttonByText('Accept…')).toBeUndefined()
    expect(buttonByText('Reject…')).toBeUndefined()
    wrapper.unmount()
  })

  it('downloads a file through the authorized submission file route', async () => {
    const wrapper = await mountLoaded()
    await openFirstSubmission()

    buttonByText('Download')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(adminDownloadSubmissionFile).toHaveBeenCalledWith(
      boardUuid,
      submission().uuid,
      '55555555-5555-4555-8555-555555555555',
    )
    expect(window.open).toHaveBeenCalledWith('https://files.example.test/signed', '_blank', 'noopener,noreferrer')
    wrapper.unmount()
  })
})
