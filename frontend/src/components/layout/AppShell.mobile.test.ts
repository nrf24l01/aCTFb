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
    expect(source).toMatch(/class="sticky top-0 z-30 flex flex-wrap items-stretch[^"]*"/)
    // The participant header wraps onto its own full-width row on mobile and
    // returns inline from md up.
    expect(source).toMatch(/max-md:order-last max-md:basis-full max-md:w-full/)
  })

  it('stacks the board and module switchers as full-width rows on mobile', () => {
    const source = participantHeader()
    expect(source).toMatch(/flex-col items-stretch[^"]*md:flex-row/)
    expect(source).not.toMatch(/max-w-44 flex-1/)
    expect(source).toMatch(/md:w-auto/)
  })

  it('keeps the scoreboard entry reachable in the mobile context row', () => {
    const source = participantHeader()
    // The dedicated md:block-hidden scoreboard link moved into the context row.
    expect(source).not.toMatch(/hidden shrink-0[^"]*md:block/)
  })
})
