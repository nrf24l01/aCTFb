import { onMounted, onUnmounted, ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRouter } from 'vue-router'
import type { RouteLocationNormalized } from 'vue-router'
import { registerDirtyState } from '@/shared/lib/dirtyState'

/**
 * Dirty-state guard for the dedicated authoring pages.
 *
 * Every full-page editor needs the same three behaviours: a route change while
 * the form is dirty is blocked and asks for an explicit discard, closing the
 * tab warns, and a save-driven navigation must not prompt twice. Keeping that in
 * one helper means the pages cannot drift in how they guard unsaved work.
 *
 * A route change reaches a page in two different ways:
 *
 * - Leaving the page (another route record) runs `onBeforeRouteLeave`.
 * - Vue Router *reuses* the same component instance for a param change on the
 *   same route record, so only `onBeforeRouteUpdate` runs. Without that hook the
 *   page's own reload watcher would fetch the other record and overwrite the
 *   draft with no prompt at all. `identityParams` names the params that identify
 *   the edited record; a query-only change (`?section=`, `?module=`) is
 *   presentation state and must stay unguarded, or ordinary navigation inside
 *   the studio would nag.
 *
 * `isDirty` is the surface's own snapshot check (never a persisted value).
 * Nothing is discarded without an explicit confirmation, and no form state is
 * stored or logged.
 */
export interface EditorPageGuardOptions {
  /**
   * Route params that identify the edited record. Any change is a different
   * draft and is guarded. When omitted, every param is treated as identity, so
   * an unconfigured page fails closed rather than silently dropping a draft.
   */
  identityParams?: string[]
}

function paramValue(location: RouteLocationNormalized, name: string): string {
  const value = location.params[name]
  return Array.isArray(value) ? value.join('/') : String(value ?? '')
}

export function useEditorPageGuard(isDirty: () => boolean, options: EditorPageGuardOptions = {}) {
  const unregisterDirtyState = registerDirtyState(isDirty)
  const router = useRouter()
  const allowLeave = ref(false)
  const discardOpen = ref(false)
  const pendingPath = ref<string | null>(null)
  let disposed = false

  function identityChanged(to: RouteLocationNormalized, from: RouteLocationNormalized): boolean {
    const names = options.identityParams
    if (!names) {
      const all = new Set([...Object.keys(to.params), ...Object.keys(from.params)])
      return [...all].some((name) => paramValue(to, name) !== paramValue(from, name))
    }
    return names.some((name) => paramValue(to, name) !== paramValue(from, name))
  }

  /** Cancels the navigation and asks once; the URL stays until the author decides. */
  function block(to: RouteLocationNormalized): false {
    pendingPath.value = to.fullPath
    discardOpen.value = true
    return false
  }

  onBeforeRouteLeave((to) => {
    if (disposed || allowLeave.value || !isDirty()) return true
    return block(to)
  })

  onBeforeRouteUpdate((to, from) => {
    if (disposed || allowLeave.value || !isDirty()) return true
    // A query-only change is presentation state, not a different draft.
    if (!identityChanged(to, from)) return true
    return block(to)
  })

  /** Runs a save-driven navigation without triggering the discard prompt. */
  async function navigate(action: () => Promise<unknown>) {
    allowLeave.value = true
    try {
      await action()
    } finally {
      allowLeave.value = false
    }
  }

  async function discardAndLeave() {
    discardOpen.value = false
    const path = pendingPath.value
    pendingPath.value = null
    if (!path || disposed) return
    await navigate(() => router.push(path))
  }

  function keepEditing() {
    discardOpen.value = false
    pendingPath.value = null
  }

  function warnBeforeUnload(event: BeforeUnloadEvent) {
    if (!isDirty()) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMounted(() => window.addEventListener('beforeunload', warnBeforeUnload))
  onUnmounted(() => {
    unregisterDirtyState()
    disposed = true
    discardOpen.value = false
    pendingPath.value = null
    window.removeEventListener('beforeunload', warnBeforeUnload)
  })

  return {
    allowLeave,
    discardOpen,
    pendingPath,
    navigate,
    discardAndLeave,
    keepEditing,
  }
}
