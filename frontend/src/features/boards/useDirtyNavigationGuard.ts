import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Ref } from 'vue'
import { useRouter } from 'vue-router'
import { registerDirtyState } from '@/shared/lib/dirtyState'

/**
 * Unsaved-work navigation guard for a route component.
 *
 * Vue Router aborts a navigation when a guard returns `false` and restores the
 * history position itself (an aborted popstate is reverted with
 * `routerHistory.go(-delta)` with listeners paused). That makes `false` the
 * correct answer for "keep the draft": the URL, the history index and the
 * mounted form all stay exactly as they were.
 *
 * Confirming Discard must then *replay the same traversal*, not push a new
 * entry. Rebuilding the destination with `push`/`replace` destroys the forward
 * stack: `[before, module, overlay]` became `[before, module, module]`, so the
 * next Back was dead and Forward could never reopen the task. The real signed
 * delta is recorded from `history.listen` and replayed with `history.go(delta)`,
 * which keeps Back and Forward working exactly as if the draft had been clean.
 *
 * Only genuinely programmatic navigations (a link click, a route push/replace)
 * are replayed with push/replace, because those never touched the history
 * position in the first place.
 *
 * Only unsaved, non-persisted manual work participates. A typed flag never does.
 */
export interface DirtyNavigationRequest {
  fullPath: string
  /**
   * Replay strategy when the aborted navigation did not traverse history.
   * Callers know this exactly: a link/push is `push`, an in-place close is
   * `replace`. It is ignored when a real traversal delta was recorded.
   */
  fallback: 'push' | 'replace'
}

/**
 * `delta !== 0` is the only reliable traversal signal: both browser and memory
 * history report push/replace as `delta: 0`, and memory history even reports
 * them with `type: 'pop'`. So the kind is derived from the delta alone and the
 * caller's `fallback` distinguishes push from replace.
 */
interface RecordedNavigation {
  delta: number
  fullPath: string
}

export interface DirtyNavigationGuard {
  /** Accessible confirmation state, rendered by the route component. */
  confirmOpen: Ref<boolean>
  /** False when the navigation must be aborted because real work is unsaved. */
  allow: (request: DirtyNavigationRequest) => boolean
  /** True exactly once, for the navigation the participant confirmed. */
  consumeBypass: (fullPath: string) => boolean
  /** User chose to keep editing: stay on the current URL with the draft. */
  stay: () => void
  /** User chose to discard: replay the exact aborted navigation once. */
  discard: () => void
  /** Explicit cleanup; also runs on unmount. */
  dispose: () => void
}

export function useDirtyNavigationGuard(options: { isDirty: () => boolean }): DirtyNavigationGuard {
  const unregisterDirtyState = registerDirtyState(options.isDirty)
  const router = useRouter()
  const confirmOpen = ref(false)
  let pending: (RecordedNavigation & { fallback: 'push' | 'replace' }) | null = null
  // The most recent history event. `history.listen` fires before the route
  // guards for a traversal, so this is already populated when `allow` runs.
  let recorded: RecordedNavigation | null = null
  // Armed only while a confirmed replay is in flight; `history.go` is void and
  // asynchronous, so this cannot be cleared synchronously in `discard`.
  let bypassFor: string | null = null
  let disposed = false

  const stopListening = router.options.history.listen((to, _from, info) => {
    recorded = { delta: info.delta, fullPath: to }
  })

  // Every completed navigation disarms the bypass. `consumeBypass` already
  // clears it on the replayed guard, so by `afterEach` the only thing left to
  // handle is a replay that never reached this component (aborted by another
  // guard, superseded, or out of range): it must not stay armed for a later,
  // unrelated navigation to the same path.
  const stopAfterEach = router.afterEach(() => {
    bypassFor = null
  })

  function consumeBypass(fullPath: string): boolean {
    if (bypassFor === null) return false
    if (bypassFor !== fullPath) {
      // A different destination arrived first: the replay is no longer current.
      bypassFor = null
      return false
    }
    bypassFor = null
    return true
  }

  function allow(request: DirtyNavigationRequest): boolean {
    if (!options.isDirty()) return true
    // Keep the caller's fallback alongside the recorded delta.
    pending = {
      delta: recorded && recorded.fullPath === request.fullPath ? recorded.delta : 0,
      fullPath: request.fullPath,
      fallback: request.fallback,
    }
    confirmOpen.value = true
    return false
  }

  function stay() {
    confirmOpen.value = false
    pending = null
  }

  function discard() {
    const target = pending
    confirmOpen.value = false
    pending = null
    if (!target || disposed) return
    bypassFor = target.fullPath
    if (target.delta !== 0) {
      // Replay the same traversal: Back stays Back and Forward stays available.
      router.options.history.go(target.delta)
      return
    }
    // Genuinely programmatic navigation: it never moved the history position,
    // so repeating it with push/replace is the faithful replay.
    if (target.fallback === 'replace') void router.replace(target.fullPath)
    else void router.push(target.fullPath)
  }

  /**
   * The browser can still reload or close the tab. Native warning only while
   * real unsaved work exists; nothing is persisted to recover it.
   */
  function warnBeforeUnload(event: BeforeUnloadEvent) {
    if (!options.isDirty()) return
    event.preventDefault()
    // Older browsers only show the prompt when returnValue is set.
    event.returnValue = ''
  }

  function dispose() {
    if (disposed) return
    disposed = true
    unregisterDirtyState()
    stopListening()
    stopAfterEach()
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnBeforeUnload)
  }

  onMounted(() => window.addEventListener('beforeunload', warnBeforeUnload))
  onBeforeUnmount(dispose)

  return { confirmOpen, allow, consumeBypass, stay, discard, dispose }
}
