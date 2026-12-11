import { expect, it } from 'vitest'
import { hasUnsavedChanges, registerDirtyState } from './dirtyState'

it('tracks active in-memory drafts and forgets disposed editors', () => {
  let dirty = false
  const dispose = registerDirtyState(() => dirty)
  expect(hasUnsavedChanges()).toBe(false)
  dirty = true
  expect(hasUnsavedChanges()).toBe(true)
  dispose()
  expect(hasUnsavedChanges()).toBe(false)
})
