import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ScoreboardTable from '@/features/boards/components/ScoreboardTable.vue'
import type { ScoreboardItem } from '@/shared/types/api'

const items: ScoreboardItem[] = [
  { place: 1, subject: { type: 'TEAM', uuid: 't-1', name: 'Kernel Panic' }, score: 1500, solvedCount: 6, firstBloodCount: 2 },
  { place: 1, subject: { type: 'TEAM', uuid: 't-2', name: 'Null Pointer' }, score: 1500, solvedCount: 6, firstBloodCount: 0 },
  { place: 3, subject: { type: 'TEAM', uuid: 't-3', name: 'Your team' }, score: 1100, solvedCount: 4, firstBloodCount: 1 },
]

function mountTable(own: ScoreboardItem | null = null) {
  return mount(ScoreboardTable, { props: { items, own } })
}

describe('ScoreboardTable First Blood', () => {
  it('adds an accessible First Blood count column with tabular numerals', () => {
    const wrapper = mountTable()
    const headers = wrapper.findAll('th')
    expect(headers.some((header) => header.text().includes('First Blood'))).toBe(true)
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]!.text()).toContain('2')
    expect(rows[1]!.text()).toContain('0')
    expect(rows[2]!.text()).toContain('1')
    wrapper.unmount()
  })
})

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
    // RF06: the ranking shows the authoritative solved count per subject.
    expect(rows.map((row) => row.findAll('td')[3]?.text())).toEqual(['6', '6', '4'])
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

  it('fills a coherent width without stretching cells arbitrarily', () => {
    const wrapper = mount(ScoreboardTable, { props: { items: [items[0]!], own: null } })
    // V4: the ranking fills its width-constrained container instead of hugging
    // the upper-left corner as a narrow w-fit table.
    const scroll = wrapper.get('[data-slot="scoreboard-scroll"]')
    expect(scroll.classes()).toContain('w-full')
    expect(scroll.classes()).toContain('max-w-full')

    const table = wrapper.get('table')
    expect(table.classes()).toContain('w-full')
    expect(table.classes()).toContain('min-w-[28rem]')

    const nameCell = wrapper.findAll('tbody tr')[0]!.findAll('td')[1]!
    expect(nameCell.classes()).not.toContain('w-full')
    expect(nameCell.get('span').classes()).toContain('truncate')
    expect(nameCell.get('span').classes()).toContain('max-w-[16rem]')
    wrapper.unmount()
  })
})

describe('ScoreboardTable sorting', () => {
  function header(wrapper: ReturnType<typeof mountTable>, key: 'participant' | 'score') {
    return wrapper.get(`[data-slot="ranking-sort"][data-sort-key="${key}"]`)
  }

  it('exposes each sortable header as a native button for Enter and Space', () => {
    const wrapper = mountTable()
    const participant = header(wrapper, 'participant')
    expect(participant.element.tagName).toBe('BUTTON')
    expect(participant.attributes('type')).toBe('button')
    // Native buttons activate on Enter/Space without a keydown handler.
    expect(participant.attributes('tabindex')).toBeUndefined()
    expect(participant.attributes('role')).toBeUndefined()

    const heads = wrapper.findAll('thead th')
    expect(heads[0]?.find('button').exists()).toBe(false)
    expect(heads[0]?.text()).toBe('Rank')
    wrapper.unmount()
  })

  it('cycles aria-sort on the header and shows the visible direction', async () => {
    const wrapper = mountTable()
    const head = () => wrapper.findAll('thead th')[1]!

    expect(head().attributes('aria-sort')).toBe('none')
    expect(header(wrapper, 'participant').text()).toContain('↕')

    await header(wrapper, 'participant').trigger('click')
    expect(head().attributes('aria-sort')).toBe('ascending')
    expect(header(wrapper, 'participant').text()).toContain('▲')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Kernel Panic',
      'Null Pointer',
      'Your team',
    ])

    await header(wrapper, 'participant').trigger('click')
    expect(head().attributes('aria-sort')).toBe('descending')
    expect(header(wrapper, 'participant').text()).toContain('▼')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Your team',
      'Null Pointer',
      'Kernel Panic',
    ])

    await header(wrapper, 'participant').trigger('click')
    expect(head().attributes('aria-sort')).toBe('none')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Kernel Panic',
      'Null Pointer',
      'Your team',
    ])
    wrapper.unmount()
  })

  it('keeps canonical places and server tie order while sorted by score', async () => {
    const wrapper = mountTable()
    await header(wrapper, 'score').trigger('click')

    const rows = wrapper.findAll('tbody tr')
    expect(wrapper.findAll('thead th')[2]?.attributes('aria-sort')).toBe('descending')
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(rows.map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Kernel Panic',
      'Null Pointer',
      'Your team',
    ])
    expect(rows.map((row) => row.findAll('td')[2]?.text())).toEqual(['1500', '1500', '1100'])
    wrapper.unmount()
  })

  it('states that the sort is a local view of the loaded list', async () => {
    const wrapper = mountTable()
    expect(wrapper.find('[data-slot="ranking-sort-note"]').exists()).toBe(false)

    await header(wrapper, 'participant').trigger('click')
    const note = wrapper.get('[data-slot="ranking-sort-note"]').text()
    expect(note).toContain('participant name, ascending')
    expect(note).toContain('Places stay as assigned by the server')
    wrapper.unmount()
  })

  it('does not lose the own marker when the order changes', async () => {
    const wrapper = mountTable(items[2]!)
    await header(wrapper, 'participant').trigger('click')

    // Both layouts (compact + desktop table) carry the own marker; assert the
    // desktop table row keeps its canonical place after sorting.
    const ownRows = wrapper.findAll('[data-own="true"]')
    expect(ownRows.length).toBeGreaterThanOrEqual(2)
    const tableRow = ownRows.find((row) => row.findAll('td').length > 0)!
    expect(tableRow.text()).toContain('Your team')
    expect(tableRow.text()).toContain('You')
    expect(tableRow.findAll('td')[0]?.text()).toBe('3')
    wrapper.unmount()
  })
})
