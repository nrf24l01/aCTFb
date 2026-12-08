import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  THEME_STORAGE_KEY,
  applyTheme,
  getThemeStorage,
  initializeTheme,
  readStoredThemeId,
  writeStoredThemeId,
} from './preference'
import type { ThemeStorage } from './preference'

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

function root(): HTMLElement {
  const element = document.createElement('div')
  document.body.append(element)
  return element
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme')
  window.localStorage.clear()
})

describe('theme preference', () => {
  it('initializes the default when no preference exists', () => {
    const element = root()
    expect(initializeTheme(element, memoryStorage())).toBe('industrial')
    expect(element.dataset.theme).toBe('industrial')
  })

  it('uses window.localStorage and the document root by default', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'graphite')
    expect(initializeTheme()).toBe('graphite')
    expect(document.documentElement.dataset.theme).toBe('graphite')
  })

  it('applies a stored, registered preference', () => {
    const element = root()
    const storage = memoryStorage({ [THEME_STORAGE_KEY]: 'graphite' })
    expect(initializeTheme(element, storage)).toBe('graphite')
    expect(element.dataset.theme).toBe('graphite')
  })

  it('ignores invalid or hostile stored values and keeps the default', () => {
    const element = root()
    const storage = memoryStorage({
      [THEME_STORAGE_KEY]: 'graphite; background:url(https://evil.example/a.css)',
    })
    expect(initializeTheme(element, storage)).toBe('industrial')
    expect(element.dataset.theme).toBe('industrial')
    // A rejected value is not rewritten or executed.
    expect(storage.entries).toEqual({
      [THEME_STORAGE_KEY]: 'graphite; background:url(https://evil.example/a.css)',
    })
  })

  it('falls back safely when storage is unavailable', () => {
    const element = root()
    const unavailable: ThemeStorage = {
      getItem: () => {
        throw new Error('storage disabled')
      },
      setItem: () => {
        throw new Error('storage disabled')
      },
    }
    expect(() => initializeTheme(element, unavailable)).not.toThrow()
    expect(element.dataset.theme).toBe('industrial')
    expect(readStoredThemeId(unavailable)).toBeNull()
    expect(() => writeStoredThemeId('graphite', unavailable)).not.toThrow()
  })

  it('falls back safely when the storage object itself cannot be obtained', () => {
    const element = root()
    expect(() => initializeTheme(element, null)).not.toThrow()
    expect(element.dataset.theme).toBe('industrial')
  })

  it('stores only the validated preference ID', () => {
    const storage = memoryStorage()
    writeStoredThemeId('graphite', storage)
    expect(storage.entries).toEqual({ [THEME_STORAGE_KEY]: 'graphite' })
    expect(readStoredThemeId(storage)).toBe('graphite')
  })

  it('refuses to persist an unregistered ID even when called from untyped code', () => {
    const storage = memoryStorage()
    writeStoredThemeId('not-a-theme' as never, storage)
    expect(storage.entries).toEqual({})
  })

  it('does not throw when localStorage access itself is denied', () => {
    const getter = vi
      .spyOn(window, 'localStorage', 'get')
      .mockImplementation(() => {
        throw new Error('SecurityError')
      })
    expect(getThemeStorage()).toBeNull()
    getter.mockRestore()
  })

  it('applies invalid IDs as the default rather than arbitrary CSS values', () => {
    const element = root()
    expect(applyTheme('industrial', element)).toBe('industrial')
    expect(element.dataset.theme).toBe('industrial')
    expect(applyTheme('rule: body{display:none}', element)).toBe('industrial')
    expect(element.dataset.theme).toBe('industrial')
  })
})