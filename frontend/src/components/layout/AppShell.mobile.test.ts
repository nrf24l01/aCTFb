import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * V4 mobile shell contract (§8): `Menu | aCTFb | Account` form the top row;
 * board context and the module switcher drop to their own row on narrow
 * screens with meaningfully readable names. These are DOM-structure checks —
 * real-viewport behaviour is covered by the browser suites.
 */
const shell = () => readFileSync(resolve(process.cwd(), 'src/components/layout/AppShell.vue'), 'utf8')
const participantHeader = () => readFileSync(resolve(process.cwd(), 'src/components/layout/ParticipantHeader.vue'), 'utf8')

describe('V4 mobile participant shell', () => {
  it('lets the context row wrap below the top bar on narrow screens', () => {
    const source = shell()
    // Fix D: items-center keeps the menu trigger on the brand axis even when
    // the context row wraps below.
    expect(source).toMatch(/class="sticky top-0 z-30 flex flex-wrap items-center[^"]*"/)
    // The participant header wraps onto its own full-width row on mobile and
    // returns inline from md up.
    expect(source).toMatch(/max-md:order-last max-md:basis-full max-md:w-full/)
  })

  it('shows the board and module switchers side by side as one context row on mobile', () => {
    const source = participantHeader()
    // RF09 final: one compact context row (two selects side by side), not two
    // stacked rows; the scoreboard action moved to the top bar.
    expect(source).toMatch(/grid grid-cols-2 items-stretch gap-1[^"]*md:flex/)
    expect(source).not.toMatch(/max-w-44 flex-1/)
    expect(source).toMatch(/md:w-auto/)
  })

  it('keeps the scoreboard entry reachable on phones from the top bar', () => {
    const source = participantHeader()
    // The context-row link is desktop-only; phones use the shell top-bar action.
    expect(source).toMatch(/hidden md:inline-flex/)
    const shell = readFileSync(resolve(process.cwd(), 'src/components/layout/AppShell.vue'), 'utf8')
    expect(shell).toContain(":aria-label=\"t('navigation.scoreboard')\"")
  })
})
