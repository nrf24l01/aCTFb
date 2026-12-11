// Only predicates are registered. No draft values or secrets leave the editor.
const activeDrafts = new Set<() => boolean>()

export function registerDirtyState(isDirty: () => boolean): () => void {
  activeDrafts.add(isDirty)
  return () => { activeDrafts.delete(isDirty) }
}

export function hasUnsavedChanges(): boolean {
  return [...activeDrafts].some((isDirty) => isDirty())
}
