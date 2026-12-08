import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  LEGACY_THEME_ALIASES,
  REQUIRED_THEME_TOKENS,
  REQUIRED_TAILWIND_COLORS,
  THEME_SELECTORS,
} from './tokens'

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
const css = read('src/style.css')
const mainTs = read('src/main.ts')

function blockBody(source: string, selector: string): string {
  const start = source.indexOf(selector)
  if (start === -1) throw new Error(`selector not found: ${selector}`)
  const open = source.indexOf('{', start)
  if (open === -1) throw new Error(`no block for: ${selector}`)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  throw new Error(`unclosed block for: ${selector}`)
}

function declarations(source: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const match of source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    result.set(match[1]!, match[2]!.trim())
  }
  return result
}

describe('theme token contract', () => {
  it('declares a complete, identical semantic token set for every theme', () => {
    const baseline = new Set(
      REQUIRED_THEME_TOKENS.map((token) => token.trim()).filter(Boolean),
    )
    for (const selector of THEME_SELECTORS) {
      const tokens = declarations(blockBody(css, selector))
      const missing = [...baseline].filter((token) => !tokens.has(token))
      expect(missing, `${selector} is missing semantic tokens`).toEqual([])
    }
  })

  it('maps every semantic role to a Tailwind color utility', () => {
    const themeBlock = declarations(blockBody(css, '@theme inline'))
    const missing = REQUIRED_TAILWIND_COLORS.filter(
      (name) => !themeBlock.has(`--color-${name}`),
    )
    expect(missing, '@theme inline is missing mappings').toEqual([])
    for (const name of REQUIRED_TAILWIND_COLORS) {
      expect(themeBlock.get(`--color-${name}`)).toMatch(/^var\(--[a-z0-9-]+\)$/)
    }
  })

  it('keeps legacy consumers on semantic aliases instead of fixed colors', () => {
    const root = declarations(blockBody(css, ':root {'))
    for (const [alias, role] of Object.entries(LEGACY_THEME_ALIASES)) {
      expect(root.get(alias), `${alias} alias`).toBe(`var(${role})`)
    }
  })

  it('defines solved and scoreboard-self domain tokens in both themes', () => {
    for (const selector of THEME_SELECTORS) {
      const tokens = declarations(blockBody(css, selector))
      expect(tokens.get('--challenge-solved-bg')).toBeTruthy()
      expect(tokens.get('--challenge-solved-border')).toBeTruthy()
      expect(tokens.get('--challenge-solved-text')).toBeTruthy()
      expect(tokens.get('--scoreboard-self-bg')).toBeTruthy()
      expect(tokens.get('--scoreboard-self-border')).toBeTruthy()
      expect(tokens.get('--scoreboard-self-text')).toBeTruthy()
      expect(tokens.get('--status-success-ink')).toBeTruthy()
      expect(tokens.get('--status-error-surface')).toBeTruthy()
      expect(tokens.get('--status-restricted-border')).toBeTruthy()
    }
  })

  it('uses strong control and focus boundaries instead of decorative dividers', () => {
    for (const selector of THEME_SELECTORS) {
      const tokens = declarations(blockBody(css, selector))
      expect(tokens.get('--input')).not.toBe(tokens.get('--border'))
      expect(tokens.get('--ring')).toBeTruthy()
    }
  })

  it('loads fonts locally and never from a remote stylesheet', () => {
    expect(css).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/)
    expect(css).not.toMatch(/@import\s+url\(/)
    expect(css).not.toMatch(/https?:\/\//)
    expect(mainTs).toContain('@fontsource/ibm-plex-sans/400.css')
    expect(mainTs).not.toMatch(/fonts\.googleapis\.com|@import\s+url\(/)
  })

  it('reserves proportional type for UI and mono for technical content', () => {
    const themeBlock = declarations(blockBody(css, '@theme inline'))
    expect(themeBlock.get('--font-sans')).toContain('IBM Plex Sans')
    expect(themeBlock.get('--font-mono')).toContain('IBM Plex Mono')
    expect(themeBlock.get('--font-heading')).toContain('IBM Plex Sans')
    expect(css).toMatch(/\.markdown-body code[\s\S]*?font-family:\s*var\(--font-mono\)/)
  })
})