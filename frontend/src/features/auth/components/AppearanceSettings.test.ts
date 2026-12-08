import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import AppearanceSettings from './AppearanceSettings.vue'
import { currentThemeId, selectTheme, themeLabel, themeOptions } from './appearance'
import { DEFAULT_THEME_ID, THEMES, THEME_STORAGE_KEY } from '@/shared/theme'
import type { ThemeStorage } from '@/shared/theme'

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & {
  entries: Record<string, string>
} {
  const entries = { ...initial }
  return {
    entries,
    getItem: (key) => (key in entries ? entries[key]! : null),
    setItem: (key, value) => {
      entries[key] = value
    },
  }
}

function radio(wrapper: ReturnType<typeof mount>, id: string) {
  return wrapper.findAll('input[type="radio"]').find(
    (input) => (input.element as HTMLInputElement).value === id,
  )!
}

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

describe('appearance helpers', () => {
  it('offers only registered theme IDs from the shared registry', () => {
    expect(themeOptions().map((option) => option.id)).toEqual(THEMES.map((theme) => theme.id))
    expect(themeOptions().every((option) => THEMES.some((theme) => theme.id === option.id))).toBe(true)
    expect(themeLabel('graphite')).toBe('Graphite')
  })

  it('falls back to the default when nothing is stored', () => {
    expect(currentThemeId(memoryStorage())).toBe(DEFAULT_THEME_ID)
  })

  it('reads a stored, registered ID and ignores an unregistered one', () => {
    expect(currentThemeId(memoryStorage({ [THEME_STORAGE_KEY]: 'graphite' }))).toBe('graphite')
    expect(currentThemeId(memoryStorage({ [THEME_STORAGE_KEY]: 'neon' }))).toBe(DEFAULT_THEME_ID)
  })

  it('persists only the validated ID and applies it to the document root', () => {
    const storage = memoryStorage()
    expect(selectTheme('graphite', storage)).toBe('graphite')
    expect(storage.entries).toEqual({ [THEME_STORAGE_KEY]: 'graphite' })
    expect(document.documentElement.dataset.theme).toBe('graphite')
  })

  it('never persists hostile input and resolves it to the default', () => {
    const storage = memoryStorage()
    const hostile = 'graphite; background:url(https://evil.example/a.css)'
    expect(selectTheme(hostile, storage)).toBe(DEFAULT_THEME_ID)
    expect(storage.entries).toEqual({ [THEME_STORAGE_KEY]: DEFAULT_THEME_ID })
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME_ID)
  })

  it('keeps working in memory when storage throws', () => {
    const unavailable: ThemeStorage = {
      getItem: () => {
        throw new Error('storage disabled')
      },
      setItem: () => {
        throw new Error('storage disabled')
      },
    }
    expect(currentThemeId(unavailable)).toBe(DEFAULT_THEME_ID)
    expect(() => selectTheme('graphite', unavailable)).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('graphite')
  })
})

describe('AppearanceSettings', () => {
  it('renders an accessible radio group with the stored theme selected', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'graphite')
    const wrapper = mount(AppearanceSettings)

    const fieldset = wrapper.get('fieldset')
    expect(fieldset.get('legend').text()).toBe('Theme')
    const radios = wrapper.findAll('input[type="radio"]')
    expect(radios).toHaveLength(THEMES.length)
    expect(radios.every((input) => input.attributes('name') === 'appearance-theme')).toBe(true)
    expect((radio(wrapper, 'graphite').element as HTMLInputElement).checked).toBe(true)
    expect((radio(wrapper, 'industrial').element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('Graphite')
  })

  it('falls back to the default theme for an unregistered stored value', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'neon; background:red')
    const wrapper = mount(AppearanceSettings)

    expect((radio(wrapper, DEFAULT_THEME_ID).element as HTMLInputElement).checked).toBe(true)
    // Reading never rewrites the rejected value.
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('neon; background:red')
  })

  it('persists the chosen ID locally and applies it', async () => {
    const wrapper = mount(AppearanceSettings)
    expect((radio(wrapper, DEFAULT_THEME_ID).element as HTMLInputElement).checked).toBe(true)

    await radio(wrapper, 'graphite').setValue()

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('graphite')
    expect(document.documentElement.dataset.theme).toBe('graphite')
    expect(wrapper.get('[role="status"]').text()).toContain('Graphite')
    // Only the preference ID is stored, never CSS.
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('background')
  })
})
