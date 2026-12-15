import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { SITE_INTRO_MAX_CHARACTERS } from '@/shared/lib/text'
import AdminSitePage from './AdminSitePage.vue'

const adminGet = vi.fn()
const update = vi.fn()
const navigation = vi.hoisted(() => ({ guards: [] as Array<(to: { fullPath: string }) => boolean>, push: vi.fn() }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: navigation.push }),
  onBeforeRouteLeave: (guard: typeof navigation.guards[number]) => navigation.guards.push(guard),
  onBeforeRouteUpdate: vi.fn(),
}))

vi.mock('@/features/site/api', () => ({
  siteApi: {
    adminGet: (...args: unknown[]) => adminGet(...args),
    update: (...args: unknown[]) => update(...args),
  },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { roles: ['admin'] } } }),
}))

async function waitForEditor() {
  await vi.waitFor(() => {
    expect(document.querySelector('[aria-label="Bold"]')).not.toBeNull()
  }, { timeout: 10_000, interval: 20 })
}

beforeEach(() => {
  navigation.guards = []
  adminGet.mockReset()
  update.mockReset()
  adminGet.mockResolvedValue({ title: 'Site', introMarkdown: '**bold**', published: true })
  update.mockResolvedValue({ title: 'Site', introMarkdown: '**bold**', published: true })
})

describe('AdminSitePage Markdown authoring', () => {
  it('preserves later edits and guards navigation after an earlier save resolves', async () => {
    const wrapper = mount(AdminSitePage, { attachTo: document.body })
    await waitForEditor()
    const title = wrapper.get('#site-title')
    await title.setValue('Submitted')
    let finish!: (value: { title: string; introMarkdown: string; published: boolean }) => void
    update.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await wrapper.get('form').trigger('submit')
    await title.setValue('Later unsaved title')
    finish({ title: 'Submitted', introMarkdown: '**bold**', published: true })
    await flushPromises()
    expect((title.element as HTMLInputElement).value).toBe('Later unsaved title')
    expect(wrapper.text()).not.toContain('Saved.')
    expect(navigation.guards.at(-1)?.({ fullPath: '/admin/boards' })).toBe(false)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    wrapper.unmount()
  })
  it('edits the introduction with the rich editor and keeps Markdown on save', async () => {
    const wrapper = mount(AdminSitePage, { attachTo: document.body })
    await waitForEditor()

    // Direct authoring: no outer Write/Preview tabs, one editor instance.
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0)
    expect(document.querySelectorAll('.ProseMirror')).toHaveLength(1)
    expect(document.querySelector('[aria-label="Bold"]')).not.toBeNull()
    expect(document.querySelector('#site-intro')).not.toBeNull()
    // No live error means no dangling IDREF.
    expect(document.getElementById('site-intro')!.hasAttribute('aria-describedby')).toBe(false)
    expect(document.getElementById('site-intro')!.getAttribute('aria-invalid')).toBe('false')

    await (document.querySelector('[aria-label="Source mode"]') as HTMLButtonElement).click()
    await flushPromises()
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('**bold**')

    await (document.querySelector('[aria-label="Visual mode"]') as HTMLButtonElement).click()
    await waitForEditor()
    expect(document.querySelectorAll('.ProseMirror')).toHaveLength(1)

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    const [body] = update.mock.calls[0] as [{ introMarkdown: string }]
    expect(body.introMarkdown).toBe('**bold**')
    wrapper.unmount()
  })

  it('does not keep the saved notice after the next edit', async () => {
    const wrapper = mount(AdminSitePage, { attachTo: document.body })
    await waitForEditor()

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).toContain('Saved.')

    await new DOMWrapper(document.getElementById('site-title')!).setValue('Renamed site')
    await flushPromises()
    expect(document.body.textContent).not.toContain('Saved.')
    wrapper.unmount()
  })

  it('blocks save when the introduction exceeds the server limit', async () => {
    adminGet.mockResolvedValue({
      title: 'Site',
      introMarkdown: 'x'.repeat(SITE_INTRO_MAX_CHARACTERS + 1),
      published: true,
    })
    const wrapper = mount(AdminSitePage, { attachTo: document.body })
    await waitForEditor()

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('at most 131,072 characters')

    // Exactly one message owns the error, and it stays visible on Preview.
    const alerts = Array.from(document.querySelectorAll('[role="alert"]'))
      .filter((element) => element.textContent?.includes('at most 131,072 characters'))
    expect(alerts).toHaveLength(1)
    const field = document.getElementById('site-intro')!
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const describedBy = field.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toContain('at most 131,072 characters')

    // The form owns the message outside the editor, so it stays visible while
    // the author works in Source mode as well.
    await (document.querySelector('[aria-label="Source mode"]') as HTMLButtonElement).click()
    await flushPromises()
    const sourceAlerts = Array.from(document.querySelectorAll('[role="alert"]'))
      .filter((element) => element.textContent?.includes('at most 131,072 characters'))
    expect(sourceAlerts).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('AdminSitePage save state (Fix G)', () => {
  it('shows the full lifecycle: dirty, saving, saved with data-state hooks', async () => {
    update.mockRejectedValueOnce(new Error('network down'))
    const wrapper = mount(AdminSitePage, { attachTo: document.body })
    await waitForEditor()

    // Dirty after an edit.
    await wrapper.get('#site-title').setValue('Edited title')
    let state = wrapper.get('[data-slot="editor-save-state"]')
    expect(state.attributes('data-state')).toBe('dirty')
    expect(state.text()).toBe('Unsaved changes.')

    // Failed save keeps the edits and states the failure.
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    state = wrapper.get('[data-slot="editor-save-state"]')
    expect(state.attributes('data-state')).toBe('failed')
    expect(state.text()).toContain('Not saved')
    expect((wrapper.get('#site-title').element as HTMLInputElement).value).toBe('Edited title')

    // Successful save clears to Saved.
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    state = wrapper.get('[data-slot="editor-save-state"]')
    expect(state.attributes('data-state')).toBe('saved')
    wrapper.unmount()
  })
})
