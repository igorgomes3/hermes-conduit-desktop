/**
 * What loaded Hermes Desktop plugins have contributed, and what Conduit makes
 * of it: the rail's buttons, the route a path opens, and where a plugin's
 * backend calls may go. No React here, so the tests read it directly.
 */
import { atom } from 'nanostores'

export const ROUTES_AREA = 'routes'
export const SIDEBAR_NAV_AREA = 'sidebar.nav'

export interface Contribution {
  /** `<plugin id>:<the plugin's own id>`. */
  id: string
  pluginId: string
  source: string
  area: string
  title?: string
  order?: number
  when?: () => boolean
  enabled?: boolean
  render?: (...args: unknown[]) => unknown
  data?: unknown
}

export const $contributions = atom<Contribution[]>([])

/** Whether a contribution counts now: not turned off, and its own `when` (one that throws says no). */
export function isLive(each: { enabled?: boolean; when?: () => boolean }): boolean {
  if (each.enabled === false) return false
  try {
    return each.when ? each.when() : true
  } catch {
    return false
  }
}

export function contributionsIn(all: readonly Contribution[], area: string): Contribution[] {
  return all
    .filter(each => each.area === area && isLive(each))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** A path under the plugin's own backend, or a throw: no `..`, no other plugin's routes. */
export function pluginBackendPath(id: string, path: string): string {
  if (!PLUGIN_ID.test(id)) throw new Error(`"${id}" is not a plugin id`)
  const [pathname, query = ''] = path.split('?', 2)
  const parts = pathname.split('/').filter(Boolean)
  let decoded: string[]
  try {
    decoded = parts.map(part => decodeURIComponent(part))
  } catch {
    throw new Error('The path is not valid')
  }
  if (decoded.some(part => part === '..' || part === '.' || part.includes('/') || part.includes('\\'))) {
    throw new Error('The path leaves the plugin’s own routes')
  }
  return `/api/plugins/${id}${parts.length ? `/${parts.join('/')}` : ''}${query ? `?${query}` : ''}`
}

export interface PluginNavItem {
  id: string
  path: string
  label: string
  codicon: string
}

const routePath = (each: Contribution): string => String((each.data as { path?: unknown } | undefined)?.path ?? '')

/** The route that answers `path`: its own, or the longest one it sits under (`/wiki/page` under `/wiki`). */
export function routeFor(all: readonly Contribution[], path: string): Contribution | null {
  const routes = contributionsIn(all, ROUTES_AREA).filter(each => {
    const own = routePath(each)
    return own && (path === own || path.startsWith(`${own}/`))
  })
  return routes.sort((a, b) => routePath(b).length - routePath(a).length)[0] ?? null
}

/** The rows plugins put in Hermes Desktop's sidebar, which Conduit shows as rail buttons. */
export function pluginNavItems(all: readonly Contribution[]): PluginNavItem[] {
  return contributionsIn(all, SIDEBAR_NAV_AREA).flatMap(each => {
    const data = (each.data ?? {}) as { path?: unknown; label?: unknown; codicon?: unknown }
    if (typeof data.path !== 'string' || !data.path.startsWith('/')) return []
    return [{ id: each.id, path: data.path, label: typeof data.label === 'string' && data.label ? data.label : each.pluginId, codicon: typeof data.codicon === 'string' ? data.codicon : '' }]
  })
}

/**
 * Asks again every `every` ms until `done()`, never while an ask is still out:
 * the next wait starts once the last ask settled, so a slow answer is not
 * replaced by a newer ask before it can land. Returns the stop.
 */
export function askUntil(ask: () => Promise<unknown>, done: () => boolean, every: number): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const wait = (): void => {
    if (stopped || done()) return
    timer = setTimeout(() => {
      timer = null
      if (stopped || done()) return
      void ask().then(wait, wait)
    }, every)
  }
  wait()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
