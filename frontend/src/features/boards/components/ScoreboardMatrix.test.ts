import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ScoreboardMatrix from '@/features/boards/components/ScoreboardMatrix.vue'
import type { ScoreboardMatrixResponse } from '@/shared/types/api'

const base: ScoreboardMatrixResponse = {
  boardUuid: 'board-1',
  updatedAt: '2026-12-07T10:00:00Z',
  limit: 50,
  offset: 0,
  total: 3,
  columnLimit: 150,
  columnOffset: 0,
  columnsTotal: 4,
  columns: [
    { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Intro', points: 100 },
    { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Cookies', points: 200 },
    { taskUuid: 't-3', moduleUuid: 'm-1', moduleName: 'Web', category: 'Injection', title: 'SQLi', points: 300 },
    { taskUuid: 't-4', moduleUuid: 'm-2', moduleName: 'Crypto', category: 'Classic', title: 'Caesar', points: 50 },
  ],
  items: [
    {
      place: 1,
      subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
      score: 1500,
      solvedCount: 2,
      cells: [
        { taskUuid: 't-1', awardedPoints: 100 },
        { taskUuid: 't-2', awardedPoints: 40 },
      ],
    },
    {
      place: 1,
      subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' },
      score: 1500,
      solvedCount: 1,
      cells: [{ taskUuid: 't-3', awardedPoints: 300 }],
    },
    {
      place: 3,
      subject: { type: 'USER', uuid: 'u-3', name: 'Your team' },
      score: 1100,
      solvedCount: 0,
      cells: [],
    },
  ],
  scoreSemantics: 'BOARD_TOTAL',
  solvedCountScope: 'VISIBLE_COLUMNS',
  historyAvailable: false,
}

const withFirstBlood: ScoreboardMatrixResponse = {
  ...base,
  items: [
    {
      ...base.items[0]!,
      firstBloodCount: 1,
      cells: [
        { taskUuid: 't-1', awardedPoints: 100, firstBlood: true },
        { taskUuid: 't-2', awardedPoints: 40 },
      ],
    },
    ...base.items.slice(1),
  ],
}

function mountMatrix(overrides: Partial<ScoreboardMatrixResponse> = {}, props: Record<string, unknown> = {}) {
  return mount(ScoreboardMatrix, {
    props: { matrix: { ...base, ...overrides }, ...props },
  })
}

describe('ScoreboardMatrix First Blood', () => {


  it('renders a gold droplet cell for the First Blood owner, distinct without colour', () => {
    const wrapper = mountMatrix(withFirstBlood)
    const cell = wrapper.get('[data-slot="matrix-cell"][data-first-blood="true"]')
    // The droplet icon is the non-colour cue alongside the check.
    expect(cell.find('[data-icon="droplet"]').exists()).toBe(true)
    expect(cell.text()).toContain('100')
    const label = cell.find('[data-slot="cell-label"]').text()
    expect(label).toContain('First blood')
    wrapper.unmount()
  })

  it('names the achievement in the accessible cell label', () => {
    const wrapper = mountMatrix(withFirstBlood)
    const label = wrapper.get('[data-slot="matrix-cell"][data-first-blood="true"]').find('[data-slot="cell-label"]').text()
    expect(label).toContain('First blood')
    expect(label).toContain('Intro')
    wrapper.unmount()
  })

  it('shows First Blood in the legend', () => {
    const wrapper = mountMatrix(withFirstBlood)
    const legend = wrapper.get('[data-slot="matrix-legend"]')
    expect(legend.text()).toContain('First blood')
    expect(legend.find('[data-icon="droplet"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('ScoreboardMatrix density (RF07)', () => {
  it('defaults to compact: ordinal headers, 48px columns, icon-only cells', () => {
    const wrapper = mountMatrix(withFirstBlood)
    const headers = wrapper.findAll('[data-slot="matrix-column"]')
    // Stable ordinals unique within the visible page, full title in the tooltip.
    expect(headers[0]!.text()).toContain('01')
    expect(headers[0]!.attributes('title')).toContain('Intro')
    expect(headers[0]!.classes()).toContain('w-12')
    // Compact cells show the state icon only; the score stays accessible.
    const fbCell = wrapper.get('[data-slot="matrix-cell"][data-first-blood="true"]')
    expect(fbCell.find('[data-icon="droplet"]').exists()).toBe(true)
    expect(fbCell.find('.tabular-nums:not(.sr-only)').exists()).toBe(false)
    expect(fbCell.find('.sr-only').text()).toContain('100')
    // Toggle exists with the two densities.
    expect(wrapper.get('[data-slot="matrix-density"][aria-pressed="true"]').text()).toBe('Compact')
    wrapper.unmount()
  })

  it('detailed mode restores full titles and awarded points per cell', async () => {
    const wrapper = mountMatrix(withFirstBlood)
    await wrapper.get('[data-slot="matrix-density"][aria-pressed="false"]').trigger('click')
    await wrapper.vm.$nextTick()

    const headers = wrapper.findAll('[data-slot="matrix-column"]')
    expect(headers[0]!.text()).toContain('Intro')
    expect(headers[0]!.classes()).not.toContain('w-12')
    const fbCell = wrapper.get('[data-slot="matrix-cell"][data-first-blood="true"]')
    expect(fbCell.text()).toContain('100')
    // Same canonical award in both densities.
    expect(fbCell.find('[data-slot="cell-label"]').text()).toContain('100')
    wrapper.unmount()
  })
})


describe('ScoreboardMatrix grouping (RF08)', () => {
  it('labels uncategorized tasks instead of rendering an empty group header', () => {
    const uncategorized: ScoreboardMatrixResponse = {
      ...base,
      columns: [
        { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: '', title: 'Intro', points: 100 },
      ],
      items: base.items.map((row) => ({ ...row, cells: row.cells.filter((cell) => cell.taskUuid === 't-1') })),
    }
    const wrapper = mountMatrix(uncategorized)
    expect(wrapper.get('[data-slot="matrix-category-group"]').text()).toBe('Uncategorized')
    wrapper.unmount()
  })

  it('keeps equal category names in different modules as separate contiguous groups', () => {
    const repeated: ScoreboardMatrixResponse = {
      ...base,
      columns: [
        { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Intro', points: 100 },
        { taskUuid: 't-2', moduleUuid: 'm-2', moduleName: 'Crypto', category: 'Warmup', title: 'Caesar', points: 50 },
      ],
      items: base.items.map((row) => ({ ...row, cells: row.cells.filter((cell) => ['t-1', 't-2'].includes(cell.taskUuid)) })),
    }
    const wrapper = mountMatrix(repeated)
    const categories = wrapper.findAll('[data-slot="matrix-category-group"]')
    expect(categories).toHaveLength(2)
    expect(categories[0]!.attributes('colspan')).toBe('1')
    expect(categories[1]!.attributes('colspan')).toBe('1')
    wrapper.unmount()
  })

  it('offers a category jump scoped to the loaded column page', async () => {
    const wrapper = mountMatrix()
    const jump = wrapper.get('[data-slot="matrix-category-jump"]')
    const options = jump.findAll('option').map((option) => option.text())
    expect(options.some((option) => option.includes('Warmup'))).toBe(true)
    expect(options.some((option) => option.includes('Injection'))).toBe(true)
    wrapper.unmount()
  })
})

describe('ScoreboardMatrix structure', () => {
  it('buckets columns by module and category identity in workspace order (Fix B)', () => {
    // Source order A1, B1, A2, B2 plus uncategorized U, then another module's A.
    const interleaved: ScoreboardMatrixResponse = {
      ...base,
      columns: [
        { taskUuid: 't-a1', moduleUuid: 'm-1', moduleName: 'Web', category: 'A', title: 'A1', points: 100 },
        { taskUuid: 't-b1', moduleUuid: 'm-1', moduleName: 'Web', category: 'B', title: 'B1', points: 100 },
        { taskUuid: 't-a2', moduleUuid: 'm-1', moduleName: 'Web', category: 'A', title: 'A2', points: 100 },
        { taskUuid: 't-b2', moduleUuid: 'm-1', moduleName: 'Web', category: 'B', title: 'B2', points: 100 },
        { taskUuid: 't-u', moduleUuid: 'm-1', moduleName: 'Web', category: '', title: 'U', points: 100 },
        { taskUuid: 't-oa', moduleUuid: 'm-2', moduleName: 'Crypto', category: 'A', title: 'A', points: 100 },
      ],
      items: [
        {
          place: 1,
          subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
          score: 100,
          solvedCount: 1,
          firstBloodCount: 1,
          cells: [{ taskUuid: 't-a1', awardedPoints: 100, firstBlood: true }],
        },
      ],
    }
    const wrapper = mountMatrix(interleaved)
    const moduleSpans = wrapper.findAll('[data-slot="matrix-module-group"]').map((group) => group.attributes('colspan'))
    expect(moduleSpans).toEqual(['5', '1'])
    const categoryTexts = wrapper.findAll('[data-slot="matrix-category-group"]').map((group) => group.text())
    expect(categoryTexts).toEqual(['A', 'B', 'Uncategorized', 'A'])
    // The award sits on A1's own column, never moved by reordering.
    expect(wrapper.get('[data-task-uuid="t-a1"]').find('[data-icon="droplet"]').exists()).toBe(true)
    expect(wrapper.get('[data-task-uuid="t-b1"]').find('[data-icon="droplet"]').exists()).toBe(false)
    // Unique jump targets, one per bucket.
    const jumpOptions = wrapper.findAll('[data-slot="matrix-category-jump"] option')
      .map((option) => option.attributes('value')).filter(Boolean)
    expect(new Set(jumpOptions).size).toBe(jumpOptions.length)
    expect(jumpOptions).toHaveLength(4)
    wrapper.unmount()
  })

  it('maps awards by task id when a bucket is split across pages (Fix B)', () => {
    const page2: ScoreboardMatrixResponse = {
      ...base,
      columns: [
        { taskUuid: 't-b2', moduleUuid: 'm-1', moduleName: 'Web', category: 'B', title: 'B2', points: 100 },
        { taskUuid: 't-u', moduleUuid: 'm-1', moduleName: 'Web', category: '', title: 'U', points: 100 },
      ],
      items: [
        {
          place: 1,
          subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
          score: 100,
          solvedCount: 1,
          cells: [{ taskUuid: 't-u', awardedPoints: 100 }],
        },
      ],
    }
    const wrapper = mountMatrix(page2)
    const uCell = wrapper.get('[data-task-uuid="t-u"] [data-slot="cell-label"]')
    expect(uCell.text()).toContain('Solved: U')
    expect(wrapper.get('[data-task-uuid="t-b2"]').find('[data-icon="droplet"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('groups task columns by module and category in server order', async () => {
    const wrapper = mountMatrix()
    await wrapper.get('[data-slot="matrix-density"][aria-pressed="false"]').trigger('click')
    await wrapper.vm.$nextTick()

    const modules = wrapper.findAll('[data-slot="matrix-module-group"]')
    expect(modules.map((cell) => cell.text())).toEqual(['Web', 'Crypto'])
    expect(modules.map((cell) => cell.attributes('colspan'))).toEqual(['3', '1'])
    expect(modules.map((cell) => cell.attributes('scope'))).toEqual(['colgroup', 'colgroup'])

    const categories = wrapper.findAll('[data-slot="matrix-category-group"]')
    expect(categories.map((cell) => cell.text())).toEqual(['Warmup', 'Injection', 'Classic'])
    expect(categories.map((cell) => cell.attributes('colspan'))).toEqual(['2', '1', '1'])

    const columns = wrapper.findAll('[data-slot="matrix-column"]')
    expect(columns.map((cell) => cell.attributes('scope'))).toEqual(['col', 'col', 'col', 'col'])
    expect(columns[0]?.attributes('title')).toBe('Intro — 100 points')
    expect(columns[0]?.text()).toContain('100 pts')

    wrapper.unmount()
  })

  it('pins rank, participant and score and keeps one named scroll region', () => {
    const wrapper = mountMatrix()

    const frozenHeaders = wrapper.findAll('thead [data-frozen="true"]')
    expect(frozenHeaders).toHaveLength(3)
    for (const cell of frozenHeaders) {
      expect(cell.classes()).toContain('sticky')
      expect(cell.attributes('rowspan')).toBe('3')
      expect(cell.attributes('scope')).toBe('col')
    }

    const firstRowCells = wrapper.findAll('tbody tr')[0]!.findAll('td')
    expect(firstRowCells[0]?.attributes('data-frozen')).toBe('true')
    expect(firstRowCells[1]?.attributes('data-frozen')).toBe('true')
    expect(firstRowCells[2]?.attributes('data-frozen')).toBe('true')
    expect(firstRowCells[0]?.classes()).toContain('sticky')
    expect(firstRowCells[1]?.classes()).toContain('left-10')

    const region = wrapper.get('[data-slot="matrix-scroll"]')
    expect(region.attributes('role')).toBe('region')
    expect(region.attributes('aria-label')).toContain('matrix')
    expect(region.attributes('tabindex')).toBe('0')
    expect(region.classes()).toContain('overflow-auto')
    expect(region.classes()).not.toContain('overflow-x-auto')

    wrapper.unmount()
  })

  it('shows a solved check or an unsolved dash and never a pending state', () => {
    const wrapper = mountMatrix()

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(3)
    const cells = wrapper.findAll('[data-slot="matrix-cell"]')
    expect(cells).toHaveLength(12)
    expect(wrapper.findAll('[data-solved="true"]')).toHaveLength(3)

    const solved = rows[0]!.findAll('[data-slot="matrix-cell"]')[0]!
    expect(solved.find('svg').exists()).toBe(true)
    expect(solved.text()).toContain('100')

    const unsolved = rows[2]!.findAll('[data-slot="matrix-cell"]')[0]!
    expect(unsolved.find('svg').exists()).toBe(false)
    expect(unsolved.text()).toContain('–')
    expect(unsolved.text()).toContain('Not solved: Intro')

    expect(wrapper.text().toLowerCase()).not.toContain('pending')
    wrapper.unmount()
  })

  it('distinguishes the frozen awarded points from the task display points', () => {
    const wrapper = mountMatrix()

    const cookies = wrapper.findAll('tbody tr')[0]!.findAll('[data-slot="matrix-cell"]')[1]!
    expect(cookies.text()).toContain('40')
    expect(cookies.find('span[title]').attributes('title')).toBe(
      'Solved: Cookies, awarded 40 of 200 points',
    )

    // The identical-award cell still states the award explicitly.
    const intro = wrapper.findAll('tbody tr')[0]!.findAll('[data-slot="matrix-cell"]')[0]!
    expect(intro.find('span[title]').attributes('title')).toBe('Solved: Intro, 100 points')
    wrapper.unmount()
  })

  it('keeps canonical scores and tied places instead of summing the cells', () => {
    const wrapper = mountMatrix()

    const rows = wrapper.findAll('tbody tr')
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(rows.map((row) => row.findAll('td')[2]?.find('span').text())).toEqual([
      '1500',
      '1500',
      '1100',
    ])
    // 100 + 40 awarded cells are not presented as the 1500 board total.
    expect(rows[0]!.findAll('td')[2]?.text()).not.toContain('140')
    // The visible fraction is compact; the accessible text spells it out.
    expect(rows[0]!.get('[data-slot="matrix-solved-count"]').text()).toBe(
      '1500 points, solved 2 of 4 shown tasks',
    )
    expect(rows[0]!.findAll('td')[2]?.findAll('span[aria-hidden="true"]').map((span) => span.text()))
      .toEqual(['1500', '2/4'])
    wrapper.unmount()
  })

  it('marks the own row by subject type and uuid with the self tokens', () => {
    const wrapper = mountMatrix({}, {
      own: { type: 'USER', uuid: 'u-3', name: 'Renamed by the user' },
    })

    const rows = wrapper.findAll('tbody tr')
    expect(rows[2]?.attributes('data-own')).toBe('true')
    expect(rows[2]?.attributes('aria-current')).toBe('true')
    expect(rows[2]?.classes()).toContain('bg-scoreboard-self')
    expect(rows[2]?.text()).toContain('You')
    expect(rows[0]?.attributes('data-own')).toBeUndefined()
    wrapper.unmount()
  })

  it('does not treat a same-uuid user as the team row', () => {
    const wrapper = mountMatrix({}, {
      own: { type: 'TEAM', uuid: 'u-3', name: 'Your team' },
    })
    expect(wrapper.find('[data-own="true"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('ScoreboardMatrix pagination and honest states', () => {
  it('shows separate row and column pages and emits the applied offsets', async () => {
    const wrapper = mountMatrix({ total: 120, columnsTotal: 320 })

    expect(wrapper.get('[data-slot="matrix-rows-status"]').text()).toBe('Participants 1–3 of 120')
    expect(wrapper.get('[data-slot="matrix-columns-status"]').text()).toBe('Tasks 1–4 of 320')

    const labels = () => wrapper.findAll('button').map((button) => button.text())
    expect(labels()).toEqual(
      expect.arrayContaining(['Next participants', 'Next tasks']),
    )
    expect(labels()).not.toContain('Previous participants')

    await wrapper.findAll('button').find((button) => button.text() === 'Next participants')!.trigger('click')
    await wrapper.findAll('button').find((button) => button.text() === 'Next tasks')!.trigger('click')
    expect(wrapper.emitted('rowPage')).toEqual([[3]])
    expect(wrapper.emitted('columnPage')).toEqual([[4]])
    wrapper.unmount()
  })

  it('offers a previous page from the middle of a bounded range', async () => {
    const wrapper = mountMatrix({ total: 120, offset: 50, columnOffset: 150, columnsTotal: 320 })

    expect(wrapper.get('[data-slot="matrix-rows-status"]').text()).toBe('Participants 51–53 of 120')
    expect(wrapper.get('[data-slot="matrix-columns-status"]').text()).toBe('Tasks 151–154 of 320')

    const buttons = wrapper.findAll('button')
    const labels = buttons.map((button) => button.text())
    expect(labels).toContain('Previous participants')
    expect(labels).toContain('Previous tasks')

    await buttons[labels.indexOf('Previous participants')]!.trigger('click')
    await buttons[labels.indexOf('Previous tasks')]!.trigger('click')
    expect(wrapper.emitted('rowPage')).toEqual([[0]])
    expect(wrapper.emitted('columnPage')).toEqual([[0]])
    wrapper.unmount()
  })

  it('states precisely that score history is unavailable (no blanket claim over first blood)', () => {
    const wrapper = mountMatrix()
    const note = wrapper.get('[data-slot="matrix-history-note"]').text()
    expect(note).toContain('Score history is unavailable for this board.')
    // No blanket claim over First Blood, which is supported and visible above.
    expect(note).not.toContain('first blood')
    expect(wrapper.get('[data-slot="matrix-score-semantics"]').text()).toContain(
      'not a sum of the columns',
    )
    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.find('svg[data-chart]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders no chart when the server reports history as available but sends none', () => {
    const wrapper = mountMatrix({ historyAvailable: true })
    expect(wrapper.find('[data-slot="matrix-history-note"]').exists()).toBe(false)
    expect(wrapper.find('canvas').exists()).toBe(false)
    wrapper.unmount()
  })

  it('explains an empty column set instead of inventing tasks', () => {
    const wrapper = mountMatrix({ columns: [], columnsTotal: 0, items: [] })
    expect(wrapper.get('[data-slot="matrix-empty"]').text()).toContain('No task columns are available')
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the last matrix and timestamp when a refresh fails', () => {
    const wrapper = mountMatrix({}, { error: new Error('offline') })
    expect(wrapper.get('[data-slot="matrix-stale"]').text()).toContain('Could not refresh the matrix')
    expect(wrapper.get('[data-slot="matrix-stale"]').text()).toContain('07 Dec 2026, 10:00 UTC')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('shows a local error instead of an empty matrix when the first load fails', () => {
    const wrapper = mount(ScoreboardMatrix, {
      props: { matrix: null, error: new Error('offline') },
    })
    expect(wrapper.get('[data-slot="matrix-error"]').text()).toContain('Could not load the matrix')
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('searches locally without renumbering places', async () => {
    const wrapper = mountMatrix({}, { search: 'null' })
    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.findAll('td')[0]?.text()).toBe('1')
    expect(wrapper.get('[data-slot="matrix-search-status"]').text()).toBe('1 of 3 shown')
    wrapper.unmount()
  })

  it('says that a local search only covers the loaded participant page', () => {
    const wrapper = mountMatrix({ total: 120 }, { search: 'null' })
    expect(wrapper.get('[data-slot="matrix-search-status"]').text()).toBe(
      '1 of 3 shown (search covers this page only)',
    )
    wrapper.unmount()
  })

  it('reports a search with no match and offers to clear it', async () => {
    const wrapper = mountMatrix({}, { search: 'nobody' })
    const empty = wrapper.get('[data-slot="matrix-search-empty"]')
    expect(empty.text()).toContain('No participant matches “nobody”')
    await empty.get('button').trigger('click')
    expect(wrapper.emitted('clearSearch')).toEqual([[]])
    wrapper.unmount()
  })

  it('shows the scroll hint only while the table itself is rendered', async () => {
    const wrapper = mountMatrix()
    expect(wrapper.find('[data-slot="matrix-hint"]').exists()).toBe(true)
    wrapper.unmount()

    const emptyColumns = mountMatrix({ columns: [], columnsTotal: 0, items: [] })
    expect(emptyColumns.find('[data-slot="matrix-hint"]').exists()).toBe(false)
    emptyColumns.unmount()

    const emptySearch = mountMatrix({}, { search: 'nobody' })
    expect(emptySearch.find('[data-slot="matrix-hint"]').exists()).toBe(false)
    emptySearch.unmount()
  })
})

describe('ScoreboardMatrix sorting', () => {
  function sortButton(wrapper: ReturnType<typeof mountMatrix>, key: string) {
    return wrapper.get(`[data-slot="matrix-sort"][data-sort-key="${key}"]`)
  }

  it('exposes participant, score and every task header as a native button', () => {
    const wrapper = mountMatrix()

    for (const key of ['participant', 'score', 'task:t-1', 'task:t-4']) {
      const button = sortButton(wrapper, key)
      expect(button.element.tagName).toBe('BUTTON')
      expect(button.attributes('type')).toBe('button')
      expect(button.attributes('tabindex')).toBeUndefined()
    }

    const heads = wrapper.findAll('thead th')
    expect(heads[0]?.text()).toBe('Rank')
    expect(heads[0]?.find('button').exists()).toBe(false)
    expect(heads[1]?.attributes('aria-sort')).toBe('none')
    expect(heads[2]?.attributes('aria-sort')).toBe('none')
    // The task header itself carries aria-sort, not only the inner button.
    expect(wrapper.findAll('[data-slot="matrix-column"]')[0]?.attributes('aria-sort')).toBe('none')
    wrapper.unmount()
  })

  it('sorts by participant with aria-sort on the header and a visible direction', async () => {
    const wrapper = mountMatrix()
    const head = () => wrapper.findAll('thead th')[1]!

    await sortButton(wrapper, 'participant').trigger('click')
    expect(head().attributes('aria-sort')).toBe('ascending')
    expect(sortButton(wrapper, 'participant').text()).toContain('▲')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Kernel', 'Null', 'Your'])

    await sortButton(wrapper, 'participant').trigger('click')
    expect(head().attributes('aria-sort')).toBe('descending')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Your', 'Null', 'Kernel'])
    wrapper.unmount()
  })

  it('sorts a task column by awarded points and keeps unsolved rows last', async () => {
    // Two subjects solved the same task with different frozen awards, and one
    // solved nothing at all: the sort must use the award, not the display points.
    const wrapper = mountMatrix({
      items: [
        {
          place: 1,
          subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
          score: 1500,
          solvedCount: 1,
          cells: [{ taskUuid: 't-2', awardedPoints: 40 }],
        },
        {
          place: 2,
          subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' },
          score: 1200,
          solvedCount: 1,
          cells: [{ taskUuid: 't-2', awardedPoints: 200 }],
        },
        {
          place: 3,
          subject: { type: 'USER', uuid: 'u-3', name: 'Your team' },
          score: 1100,
          solvedCount: 0,
          cells: [],
        },
      ],
      total: 3,
    })

    await sortButton(wrapper, 'task:t-2').trigger('click')
    const taskHead = () => wrapper.findAll('[data-slot="matrix-column"]')[1]!
    expect(taskHead().attributes('aria-sort')).toBe('descending')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Null', 'Kernel', 'Your'])
    // Board places are untouched by the sort.
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[0]?.text())).toEqual([
      '2',
      '1',
      '3',
    ])

    await sortButton(wrapper, 'task:t-2').trigger('click')
    expect(taskHead().attributes('aria-sort')).toBe('ascending')
    // Ascending still puts the unsolved row last: absence is not zero points.
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Kernel', 'Null', 'Your'])
    wrapper.unmount()
  })

  it('keeps canonical places, own marking and ties while sorted', async () => {
    const wrapper = mountMatrix({}, { own: { type: 'USER', uuid: 'u-3', name: 'Renamed' } })
    await sortButton(wrapper, 'score').trigger('click')

    const rows = wrapper.findAll('tbody tr')
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(rows.map((row) => row.findAll('td')[2]?.find('span').text())).toEqual([
      '1500',
      '1500',
      '1100',
    ])
    expect(rows[2]?.attributes('data-own')).toBe('true')
    expect(rows[2]?.text()).toContain('You')
    wrapper.unmount()
  })

  it('states the current page scope of a sort instead of implying a global order', async () => {
    const wrapper = mountMatrix({ total: 120 })
    expect(wrapper.find('[data-slot="matrix-sort-note"]').exists()).toBe(false)

    await sortButton(wrapper, 'participant').trigger('click')
    const note = wrapper.get('[data-slot="matrix-sort-note"]').text()
    expect(note).toContain('participant name, ascending')
    expect(note).toContain('Board places stay as assigned by the server')
    expect(note).toContain('3 participants on this page, not the whole board')

    await sortButton(wrapper, 'task:t-1').trigger('click')
    expect(wrapper.get('[data-slot="matrix-sort-note"]').text()).toContain(
      'awarded points for “Intro”, descending',
    )
    wrapper.unmount()
  })

  it('drops a task sort when the column page no longer contains that task', async () => {
    const wrapper = mountMatrix()
    await sortButton(wrapper, 'task:t-1').trigger('click')
    expect(wrapper.findAll('[data-slot="matrix-column"]')[0]?.attributes('aria-sort')).toBe('descending')

    await wrapper.setProps({
      matrix: {
        ...base,
        columnOffset: 150,
        columnsTotal: 320,
        columns: [
          { taskUuid: 't-9', moduleUuid: 'm-3', moduleName: 'Pwn', category: 'Stack', title: 'Overflow', points: 500 },
          { taskUuid: 't-10', moduleUuid: 'm-3', moduleName: 'Pwn', category: 'Heap', title: 'UAF', points: 600 },
        ],
        items: base.items.map((row) => ({ ...row, cells: [], solvedCount: 0 })),
      },
    })

    // No invisible sort key survives the page change; server order is back.
    expect(wrapper.find('[data-slot="matrix-sort-note"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-slot="matrix-column"]').map((head) => head.attributes('aria-sort')))
      .toEqual(['none', 'none'])
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Kernel', 'Null', 'Your'])
    wrapper.unmount()
  })

  it('keeps a participant sort and the search across a column page change', async () => {
    const wrapper = mountMatrix({}, { search: 'e' })
    await sortButton(wrapper, 'participant').trigger('click')
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[1]?.text().split(' ')[0]))
      .toEqual(['Kernel', 'Null', 'Your'])

    await wrapper.setProps({
      matrix: {
        ...base,
        columnOffset: 2,
        columnsTotal: 4,
        columns: [base.columns[2]!, base.columns[3]!],
      },
      search: 'e',
    })

    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.findAll('thead th')[1]?.attributes('aria-sort')).toBe('ascending')
    expect(wrapper.get('[data-slot="matrix-search-status"]').text()).toContain('3 of 3 shown')
    wrapper.unmount()
  })
})
