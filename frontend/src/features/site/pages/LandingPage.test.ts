import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LandingPage from './LandingPage.vue'
import { siteApi } from '@/features/site/api'
import type { SitePublic } from '@/shared/types/api'

const sessionState = {
  status: 'anonymous' as string,
  user: null as { username: string } | null,
}

vi.mock('@/features/site/api', () => ({
  siteApi: {
    getPublic: vi.fn(),
  },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: sessionState }),
}))

const getPublic = vi.mocked(siteApi.getPublic)

const site: SitePublic = {
  title: 'Autumn training',
  introMarkdown: 'Deployment **introduction**',
  published: true,
  updatedAt: '2026-11-30T09:00:00Z',
}

async function mountPage() {
  const wrapper = mount(LandingPage, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  getPublic.mockReset()
  sessionState.status = 'anonymous'
  sessionState.user = null
})

describe('LandingPage', () => {
  it('renders the published deployment introduction as sanitised Markdown', async () => {
    getPublic.mockResolvedValue({ ...site, introMarkdown: 'Deployment **introduction** <script>x</script>' })
    const wrapper = await mountPage()

    expect(wrapper.get('h1').text()).toBe('Autumn training')
    const article = wrapper.get('.markdown-body')
    expect(article.text()).toContain('Deployment introduction')
    expect(article.find('strong').text()).toBe('introduction')
    expect(article.find('script').exists()).toBe(false)
    expect(wrapper.get('a[href="/boards"]').text()).toBe('Browse boards')
  })

  it('states honestly that nothing is published yet', async () => {
    getPublic.mockResolvedValue({ ...site, published: false, introMarkdown: '' })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('This site has no published introduction yet.')
    expect(wrapper.text()).not.toContain('public boards are listed')
  })

  it('shows a retry after a transport failure instead of an empty introduction', async () => {
    getPublic.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(site)
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Could not load the introduction')
    expect(wrapper.text()).toContain('offline')

    await wrapper.findAll('button').find((button) => button.text() === 'Retry')!.trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Autumn training')
    expect(wrapper.find('.markdown-body').exists()).toBe(true)
  })

  it('links a signed-in visitor to their account instead of sign-in', async () => {
    sessionState.status = 'authenticated'
    sessionState.user = { username: 'learner' }
    getPublic.mockResolvedValue(site)
    const wrapper = await mountPage()

    expect(wrapper.get('a[href="/profile"]').text()).toBe('learner')
    expect(wrapper.find('a[href="/sign-in"]').exists()).toBe(false)
  })

  it('offers sign-in and registration to anonymous visitors', async () => {
    getPublic.mockResolvedValue(site)
    const wrapper = await mountPage()

    expect(wrapper.get('a[href="/sign-in"]').text()).toBe('Sign in')
    expect(wrapper.get('a[href="/register"]').text()).toBe('Create account')
  })
})
