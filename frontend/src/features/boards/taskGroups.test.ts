import { describe, expect, it } from 'vitest'
import {
  groupTasksByCategory,
  searchTasks,
  UNCATEGORIZED_LABEL,
} from '@/features/boards/taskGroups'
import type { TaskListItem } from '@/shared/types/api'

function task(uuid: string, title: string, category: string): TaskListItem {
  return {
    uuid,
    moduleUuid: 'module-1',
    type: 'FLAG',
    title,
    category,
    points: 100,
    status: 'AVAILABLE',
    solved: false,
    instanceRequired: false,
  }
}

describe('groupTasksByCategory', () => {
  it('keeps stable first-seen category order and server order inside a category', () => {
    const groups = groupTasksByCategory([
      task('1', 'Web one', 'web'),
      task('2', 'Pwn one', 'pwn'),
      task('3', 'Web two', 'web'),
      task('4', 'Crypto one', 'crypto'),
    ])

    expect(groups.map((group) => group.label)).toEqual(['web', 'pwn', 'crypto'])
    expect(groups[0]!.tasks.map((item) => item.title)).toEqual(['Web one', 'Web two'])
    expect(groups[1]!.tasks.map((item) => item.title)).toEqual(['Pwn one'])
  })

  it('never reorders or merges categories using the title text', () => {
    const groups = groupTasksByCategory([
      task('1', 'SQL Injection', 'Zeta'),
      task('2', 'Something else', 'Alpha'),
      task('3', 'SQL Injection again', 'Zeta'),
    ])

    expect(groups.map((group) => group.label)).toEqual(['Zeta', 'Alpha'])
  })

  it('applies the uncategorized fallback only to an empty category', () => {
    const groups = groupTasksByCategory([
      task('1', 'First', ''),
      task('2', 'Second', 'Other'),
      task('3', 'Third', '   '),
      task('4', 'Fourth', ''),
    ])

    expect(groups.map((group) => group.label)).toEqual([
      UNCATEGORIZED_LABEL,
      'Other',
    ])
    expect(groups[0]!.tasks.map((item) => item.uuid)).toEqual(['1', '3', '4'])
    expect(groups[0]!.category).toBe('')
  })

  it('returns no groups for an empty page', () => {
    expect(groupTasksByCategory([])).toEqual([])
  })
})

describe('searchTasks', () => {
  const tasks = [
    task('1', 'Basic SELECT', 'SQL Injection'),
    task('2', 'Stored XSS', 'XSS'),
    task('3', 'Warmup', ''),
  ]

  it('returns every loaded task for a blank query', () => {
    expect(searchTasks(tasks, '')).toBe(tasks)
    expect(searchTasks(tasks, '   ')).toBe(tasks)
  })

  it('matches loaded titles case-insensitively', () => {
    expect(searchTasks(tasks, 'select').map((item) => item.uuid)).toEqual(['1'])
    expect(searchTasks(tasks, 'STORED').map((item) => item.uuid)).toEqual(['2'])
  })

  it('matches loaded categories case-insensitively', () => {
    expect(searchTasks(tasks, 'sql injection').map((item) => item.uuid)).toEqual(['1'])
    expect(searchTasks(tasks, 'xss').map((item) => item.uuid)).toEqual(['2'])
  })

  it('only searches the page it was given', () => {
    expect(searchTasks(tasks.slice(0, 1), 'stored')).toEqual([])
  })
})
