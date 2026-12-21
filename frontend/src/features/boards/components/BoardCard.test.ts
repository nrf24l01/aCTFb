import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BoardCard from '@/features/boards/components/BoardCard.vue'
import type { BoardListItem } from '@/shared/types/api'

const baseBoard: BoardListItem = {
  uuid: 'board-1',
  slug: 'demo-board-slug',
  name: 'Demo board',
  moduleTypes: ['TASKS'],
  modulesCount: 4,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  startsAt: '2026-12-07T09:00:00Z',
  endsAt: '2026-12-08T09:00:00Z',
  joined: true,
}

function mountCard(board: BoardListItem) {
  return mount(BoardCard, {
    props: { board },
    global: {
      stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } },
    },
  })
}

describe('BoardCard compact catalog row', () => {
  it('is one link per board with a single action label', () => {
    const wrapper = mountCard(baseBoard)

    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.get('a').attributes('href')).toBe('/boards/board-1')
    expect(wrapper.text()).toContain('Open')
    expect(wrapper.text()).not.toContain('View')
    wrapper.unmount()
  })

  it('labels an unjoined board as View, never as an implicit join', () => {
    const wrapper = mountCard({ ...baseBoard, joined: false })

    expect(wrapper.text()).toContain('View')
    expect(wrapper.text()).not.toContain('Open')
    expect(wrapper.text()).not.toContain('Joined')
    wrapper.unmount()
  })

  it('shows real membership, schedule and module summary', () => {
    const wrapper = mountCard(baseBoard)
    const text = wrapper.text()

    expect(text).toContain('Demo board')
    expect(text).toContain('Joined')
    expect(text).toContain('07 Dec 2026, 09:00 UTC → 08 Dec 2026, 09:00 UTC')
    expect(text).toContain('4 modules · Tasks')
    wrapper.unmount()
  })

  it('never prints the generic slug, raw enums or unscheduled boilerplate', () => {
    const wrapper = mountCard({
      ...baseBoard,
      joined: false,
      startsAt: null,
      endsAt: null,
      moduleTypes: ['ATTACK_DEFENSE'],
      modulesCount: 2,
    })
    const text = wrapper.text()

    expect(text).not.toContain('demo-board-slug')
    expect(text).not.toContain('ATTACK_DEFENSE')
    expect(text).not.toContain('No schedule')
    expect(text).not.toContain('INDIVIDUAL')
    expect(text).toContain('2 modules · Attack & Defense')
    wrapper.unmount()
  })

  it('mentions a hidden rating only when it is actually hidden', () => {
    const visible = mountCard(baseBoard)
    expect(visible.text()).not.toContain('Rating is hidden')
    visible.unmount()

    const hidden = mountCard({ ...baseBoard, rating: { visibility: 'HIDDEN' } })
    expect(hidden.text()).toContain('Rating is hidden')
    hidden.unmount()
  })

  it('shows the lifecycle pill only for a non-active board', () => {
    const active = mountCard(baseBoard)
    expect(active.text()).not.toContain('Active')
    active.unmount()

    const finished = mountCard({ ...baseBoard, status: 'FINISHED' })
    expect(finished.text()).toContain('Finished')
    finished.unmount()
  })

  it('wraps a long title instead of clipping it', () => {
    const longName = 'Очень длинное название доски для проверки переноса строк в каталоге'
    const wrapper = mountCard({ ...baseBoard, name: longName })

    const title = wrapper.findAll('span').find((span) => span.text() === longName)
    expect(title).toBeDefined()
    expect(title!.classes()).toContain('break-words')
    expect(title!.classes()).not.toContain('truncate')
    wrapper.unmount()
  })
})
