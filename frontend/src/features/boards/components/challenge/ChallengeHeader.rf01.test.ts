import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * RF01: the overlay close control and the header action group must not share
 * pixels. The header explicitly reserves the chrome close's footprint, and the
 * close control stays a single instance owned by the dialog chrome.
 */
const header = () => readFileSync(resolve(process.cwd(), 'src/features/boards/components/challenge/ChallengeHeader.vue'), 'utf8')
const taskDialog = () => readFileSync(resolve(process.cwd(), 'src/features/boards/components/TaskDialog.vue'), 'utf8')

describe('RF01 modal header controls', () => {
  it('reserves the close-control footprint in the header', () => {
    const source = header()
    expect(source).toMatch(/padding-right: 3\.25rem;/)
    // The title column shrinks instead of pushing the action group around.
    expect(source).toMatch(/min-w-0/)
  })

  it('keeps exactly one close control, owned by the dialog chrome', () => {
    const source = taskDialog()
    expect(source).toContain('task-dialog__close')
    expect(source).toContain(":aria-label=\"t('challenges.closeTask')\"")
    // The header component adds no second close control.
    expect(header()).not.toContain('Close task')
    expect(header()).not.toContain('DialogClose')
  })
})
