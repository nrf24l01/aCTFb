import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ScoreboardTable from '@/features/boards/components/ScoreboardTable.vue'
import type { ScoreboardItem } from '@/shared/types/api'

const items: ScoreboardItem[] = [
  { place: 1, subject: { type: 'TEAM', uuid: 't-1', name: 'Kernel Panic' }, score: 1500 },
  { place: 1, subject: { type: 'TEAM', uuid: 't-2', name: 'Null Pointer' }, score: 1500 },
  { place: 3, subject: { type: 'TEAM', uuid: 't-3', name: 'Your team' }, score: 1100 },
]

function mountTable(own: ScoreboardItem | null = null) {
  return mount(ScoreboardTable, { props: { items, own } })
}

describe('ScoreboardTable', () => {
  it('renders canonical ranks and scores in server order, including ties', () => {
    const wrapper = mountTable()
    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(rows.map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Kernel Panic',
      'Null Pointer',
      'Your team',
    ])
    expect(rows.map((row) => row.findAll('td')[2]?.text())).toEqual(['1500', '1500', '1100'])
    expect(wrapper.text()).not.toContain('Solved')
    expect(wrapper.text()).not.toContain('Trend')
    wrapper.unmount()
  })

  it('marks only the own subject type + uuid row with the semantic self tokens', () => {
    const wrapper = mountTable({ ...items[2]!, subject: { type: 'TEAM', uuid: 't-3', name: 'Your team' } })
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]?.attributes('data-own')).toBeUndefined()
    expect(rows[2]?.attributes('data-own')).toBe('true')
    expect(rows[2]?.attributes('aria-current')).toBe('true')
    expect(rows[2]?.classes()).toContain('bg-scoreboard-self')
    expect(rows[2]?.classes()).toContain('text-scoreboard-self-text')
    expect(rows[2]?.text()).toContain('You')
    expect(rows[0]?.text()).not.toContain('You')
    wrapper.unmount()
  })

  it('does not treat a same-uuid user as the team owner', () => {
    const wrapper = mountTable({ ...items[2]!, subject: { type: 'USER', uuid: 't-3', name: 'Your team' } })
    expect(wrapper.find('[data-own="true"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the table in a labelled, keyboard-reachable local scroll container', () => {
    const wrapper = mountTable()
    const scroll = wrapper.get('[data-slot="scoreboard-scroll"]')
    expect(scroll.classes()).toContain('overflow-x-auto')
    expect(scroll.attributes('role')).toBe('region')
    expect(scroll.attributes('aria-label')).toContain('ranking')
    expect(scroll.attributes('tabindex')).toBe('0')
    wrapper.unmount()
  })
})
