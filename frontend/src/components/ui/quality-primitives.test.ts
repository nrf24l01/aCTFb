import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buttonVariants } from './button'
import { Input } from './input'
import { Textarea } from './textarea'

describe('v3 semantic control hierarchy', () => {
  it('uses the inset field role instead of tinting inputs with the control-outline color', () => {
    const input = mount(Input, { attrs: { 'aria-label': 'Flag', disabled: true } })
    const textarea = mount(Textarea, { attrs: { 'aria-label': 'Report' } })
    for (const wrapper of [input, textarea]) {
      expect(wrapper.classes()).toContain('bg-field')
      expect(wrapper.classes()).not.toContain('dark:bg-input/30')
    }
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('aria-label')).toBe('Flag')
  })

  it('reserves the accent fill for primary rather than ordinary secondary actions', () => {
    expect(buttonVariants({ variant: 'default' })).toContain('bg-primary')
    expect(buttonVariants({ variant: 'outline' })).toContain('border-input')
    expect(buttonVariants({ variant: 'outline' })).not.toContain('dark:bg-input/30')
    expect(buttonVariants({ variant: 'secondary' })).toContain('bg-secondary')
  })

  it('defines an inset field color for both complete semantic themes', () => {
    const css = readFileSync('src/style.css', 'utf8')
    expect(css).toContain('--color-field: var(--field)')
    expect(css.match(/--field: /g)).toHaveLength(2)
  })
})
