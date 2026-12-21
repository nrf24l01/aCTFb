import { afterEach, describe, expect, it } from 'vitest'
import { i18n, setLocale } from './index'

/**
 * Russian plural selection (brief §8.5): the catalogs store `one | few | many`
 * and vue-i18n's own fallback only understands `1 | other`, so the application
 * instance must register a real rule. Covered: 0, 1, 2, 5, 11, 12, 14, 21, 22,
 * 25, 101 and 111.
 */
afterEach(() => setLocale('en'))

describe('Russian plural rules', () => {
  it('selects the form the language requires, not a 1|other guess', () => {
    setLocale('ru')
    const form = (count: number) => i18n.global.t('common.points', { count }, count) as string

    expect(form(1)).toBe('1 балл')
    expect(form(21)).toBe('21 балл')
    expect(form(101)).toBe('101 балл')
    expect(form(2)).toBe('2 балла')
    expect(form(22)).toBe('22 балла')
    expect(form(5)).toBe('5 баллов')
    expect(form(0)).toBe('0 баллов')
    expect(form(11)).toBe('11 баллов')
    expect(form(12)).toBe('12 баллов')
    expect(form(14)).toBe('14 баллов')
    expect(form(25)).toBe('25 баллов')
    expect(form(111)).toBe('111 баллов')
  })

  it('keeps the English one|other shape', () => {
    setLocale('en')
    const form = (count: number) => i18n.global.t('common.points', { count }, count) as string

    expect(form(1)).toBe('1 point')
    expect(form(0)).toBe('0 points')
    expect(form(2)).toBe('2 points')
  })
})
