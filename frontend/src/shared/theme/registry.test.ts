import { describe, expect, it } from 'vitest'

import {
  DEFAULT_THEME_ID,
  THEMES,
  isThemeId,
  resolveThemeId,
  themeById,
} from './registry'

describe('theme registry', () => {
  it('defaults to Industrial and ships it first', () => {
    expect(DEFAULT_THEME_ID).toBe('industrial')
    expect(THEMES[0]?.id).toBe('industrial')
  })

  it('contains the complete Industrial and Graphite fixtures with unique IDs', () => {
    expect(THEMES.map((theme) => theme.id)).toEqual(['industrial', 'graphite'])
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(THEMES.length)
    for (const theme of THEMES) {
      expect(theme.label.trim().length).toBeGreaterThan(0)
      expect(['dark', 'light']).toContain(theme.colorScheme)
      expect(theme).not.toHaveProperty('css')
    }
  })

  it('accepts only registered theme IDs', () => {
    expect(isThemeId('industrial')).toBe(true)
    expect(isThemeId('graphite')).toBe(true)
    expect(isThemeId('GRAPHITE')).toBe(false)
    expect(isThemeId(' graphite')).toBe(false)
    expect(isThemeId('')).toBe(false)
    expect(isThemeId('__proto__')).toBe(false)
    expect(isThemeId('constructor')).toBe(false)
    expect(isThemeId(undefined)).toBe(false)
    expect(isThemeId(null)).toBe(false)
    expect(isThemeId(42)).toBe(false)
  })

  it('resolves unknown values to the default instead of accepting them', () => {
    expect(resolveThemeId('graphite')).toBe('graphite')
    expect(resolveThemeId('graphite; background: url(https://evil.example)')).toBe(
      'industrial',
    )
    expect(resolveThemeId(null)).toBe(DEFAULT_THEME_ID)
    expect(resolveThemeId({ id: 'graphite' })).toBe(DEFAULT_THEME_ID)
  })

  it('looks up a registered definition without leaking unknown IDs', () => {
    expect(themeById('industrial').label).toBe('Industrial')
    expect(themeById('graphite').colorScheme).toBe('dark')
  })
})