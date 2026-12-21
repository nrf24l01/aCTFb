import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import TaskCard from '@/features/boards/components/TaskCard.vue'
import type { TaskListItem } from '@/shared/types/api'

const baseTask: TaskListItem = {
  uuid: 'task-1',
  moduleUuid: 'module-1',
  type: 'FLAG',
  title: 'Warmup flag',
  category: 'web',
  points: 100,
  status: 'AVAILABLE',
  solved: false,
  instanceRequired: false,
}

function mountCard(task: TaskListItem, selected = false) {
  return mount(TaskCard, {
    props: { task, boardUuid: 'board-1', moduleUuid: 'module-1', selected },
    global: {
      stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } },
    },
  })
}

describe('TaskCard compact tile', () => {
  it('renders one semantic link with the exact task URL and uuid selector', () => {
    const wrapper = mountCard(baseTask)
    const link = wrapper.get('a')

    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(link.attributes('data-task-uuid')).toBe('task-1')
    expect(link.classes()).toContain('task-tile')
    wrapper.unmount()
  })

  it('wraps long titles instead of truncating them', () => {
    const title =
      'A deliberately extremely long challenge title that must remain readable in a dense module grid'
    const wrapper = mountCard({ ...baseTask, title })

    const heading = wrapper.get('.task-tile__title')
    expect(heading.text()).toBe(title)
    expect(heading.classes()).not.toContain('truncate')
    wrapper.unmount()
  })

  it('shows points on the second line and no badge wall or raw enums', () => {
    const wrapper = mountCard(baseTask)

    expect(wrapper.text()).toContain('100 pts')
    expect(wrapper.find('[data-slot="badge"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('web')
    expect(wrapper.text()).not.toContain('FLAG')
    expect(wrapper.text()).not.toContain('Flag')
    expect(wrapper.text()).not.toContain('Available')
    expect(wrapper.text()).not.toContain('AVAILABLE')
    wrapper.unmount()
  })

  it('marks solved cards with a semantic check plus label', () => {
    const wrapper = mountCard({ ...baseTask, status: 'SOLVED', solved: true })
    const link = wrapper.get('a')

    expect(link.classes()).toContain('task-tile--solved')
    expect(wrapper.findAll('svg')).toHaveLength(1)
    expect(wrapper.text()).toContain('Solved')
    expect(wrapper.find('[data-slot="badge"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows Locked as a label for locked cards without raw enum text', () => {
    const wrapper = mountCard({ ...baseTask, status: 'LOCKED' })

    expect(wrapper.get('a').classes()).not.toContain('task-tile--solved')
    expect(wrapper.text()).toContain('Locked')
    expect(wrapper.text()).not.toContain('LOCKED')
    expect(wrapper.findAll('svg')).toHaveLength(1)
    wrapper.unmount()
  })

  it('marks the selected card for the current route without colour alone', () => {
    const wrapper = mountCard(baseTask, true)
    const link = wrapper.get('a')

    expect(link.classes()).toContain('task-tile--selected')
    expect(link.attributes('aria-current')).toBe('page')
    wrapper.unmount()
  })

  it('defines the V4 state hierarchy in its scoped CSS', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/boards/components/TaskCard.vue'), 'utf8')

    // Unsolved: the elevated available surface, strong neutral border, primary
    // foreground, 19px semibold tabular points.
    expect(source).toMatch(/\.task-tile \{[^}]*background-color: var\(--challenge-available-bg\);/)
    expect(source).toMatch(/\.task-tile \{[^}]*border: 1px solid var\(--challenge-available-border\);/)
    expect(source).toMatch(/\.task-tile \{[^}]*color: var\(--challenge-available-fg\);/)
    expect(source).toMatch(/font-size: 1\.1875rem;/)
    // Solved: transparent surface, quiet neutral border (never the success
    // colour), secondary text, regular title weight, 15px points.
    expect(source).toMatch(/\.task-tile--solved \{[^}]*background-color: var\(--challenge-solved-bg\);/)
    expect(source).toMatch(/\.task-tile--solved \{[^}]*border-color: var\(--challenge-solved-border\);/)
    expect(source).not.toContain('var(--status-success-border)')
    expect(source).toMatch(/\.task-tile--solved [^{]*\{[^}]*color: var\(--challenge-solved-text\);/)
    expect(source).toMatch(/\.task-tile--solved \.task-tile__title \{[^}]*font-weight: 400;/)
    expect(source).toMatch(/\.task-tile--solved \.task-tile__points \{[^}]*font-size: 0\.9375rem;/)
    // No component-wide opacity or disabled affordance for solved tiles.
    expect(source).not.toMatch(/opacity:\s*0?\.\d/)
    // First Blood own mark uses the achievement tokens, not raw HEX.
    expect(source).toContain('.task-tile--first-blood')
    expect(source).toMatch(/\.task-tile--first-blood \{[^}]*border-color: var\(--first-blood-border\);/)
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,6}/)
  })

  it('distinguishes pending review and rejected tiles from available ones', () => {
    const pending = mountCard({ ...baseTask, mySubmissionStatus: 'PENDING_REVIEW' })
    expect(pending.get('a').classes()).toContain('task-tile--pending')
    expect(pending.text()).toContain('In review')
    pending.unmount()

    const rejected = mountCard({ ...baseTask, mySubmissionStatus: 'REJECTED' })
    expect(rejected.get('a').classes()).toContain('task-tile--rejected')
    expect(rejected.text()).toContain('Changes requested')
    rejected.unmount()
  })

  it('marks own First Blood with solved + achievement labels, distinct without colour', () => {
    const wrapper = mountCard({ ...baseTask, solved: true, firstBloodOwn: true })
    expect(wrapper.get('a').classes()).toContain('task-tile--first-blood')
    expect(wrapper.get('a').classes()).toContain('task-tile--solved')
    // Both cues: the success check + Solved and the gold droplet + First blood.
    expect(wrapper.text()).toContain('Solved')
    expect(wrapper.text()).toContain('First Blood')
    expect(wrapper.find('.task-tile__state [data-icon="droplet"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('TaskCard overlay link', () => {
  it('links to the module route with the task overlay query, not the standalone page', () => {
    const wrapper = mount(TaskCard, {
      props: { task: baseTask, boardUuid: 'board-1', moduleUuid: 'module-1' },
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
          },
        },
      },
    })

    expect(JSON.parse(wrapper.get('a').attributes('data-to')!)).toEqual({
      name: 'module',
      params: { boardUuid: 'board-1', moduleUuid: 'module-1' },
      query: { task: 'task-1' },
    })
    wrapper.unmount()
  })

  it('renders a 19px semibold points value with a secondary unit', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/boards/components/TaskCard.vue'), 'utf8')

    expect(source).toContain('.task-tile__points')
    // V4: unsolved points 18–20px semibold; solved drops to 14–16px.
    expect(source).toMatch(/\.task-tile__points\s*\{[^}]*font-size: 1\.1875rem;[^}]*font-weight: 600;/)
    expect(source).toMatch(/\.task-tile--solved \.task-tile__points\s*\{[^}]*font-size: 0\.9375rem;/)
    expect(source).toMatch(/\.task-tile__unit\s*\{[^}]*font-size: 0\.75rem;[^}]*font-weight: 400;/)
    // 76–92px tiles with 12–14px padding.
    expect(source).toContain('min-height: 5.25rem')
    expect(source).toContain('padding: 0.75rem 0.875rem')
  })
})
