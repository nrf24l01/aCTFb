import type { RouteLocationNormalizedLoaded } from 'vue-router'

/** Native lab sessions must not retain forms, run selection or timers across modules. */
export function routedViewKey(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params'>): string | undefined {
  if (route.name !== 'pentest' && route.name !== 'attack-defense') return undefined
  return `${String(route.name)}:${String(route.params.boardUuid ?? '')}:${String(route.params.moduleUuid ?? '')}`
}
