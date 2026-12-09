/**
 * The settings pages Hermes Desktop plugins register
 * (`ctx.registerSettingsPage`, Hermes' Settings > Plugins), which Conduit
 * lists at the foot of its own Settings sidebar. No React here.
 */
import { atom } from 'nanostores'
import { contributionsIn, type Contribution } from './contributions'

export const SETTINGS_PLUGINS_AREA = 'settings.plugins'

export interface PluginSettingsSubpage {
  id: string
  title: string
  render: () => unknown
}

export interface PluginSettingsEntry {
  /** The contribution's id: `<plugin id>:settings:<the page's own id>`. */
  key: string
  pluginId: string
  title: string
  /** A codicon name, or '' for the default mark. */
  icon: string
  render: () => unknown
  children: PluginSettingsSubpage[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Every plugin's settings page, by its `order`, then its title. */
export function pluginSettingsPages(all: readonly Contribution[]): PluginSettingsEntry[] {
  return contributionsIn(all, SETTINGS_PLUGINS_AREA)
    .flatMap(each => {
      const data = (each.data ?? {}) as { icon?: unknown; children?: unknown; title?: unknown; render?: unknown }
      const render = typeof each.render === 'function' ? each.render : typeof data.render === 'function' ? (data.render as () => unknown) : null
      if (!render) return []
      const children = (Array.isArray(data.children) ? data.children : []).flatMap((child: { id?: unknown; title?: unknown; render?: unknown } | null) =>
        child && text(child.id) && typeof child.render === 'function' ? [{ id: text(child.id), title: text(child.title) || text(child.id), render: child.render as () => unknown }] : []
      )
      const icon = text(data.icon)
      return [{ key: each.id, pluginId: each.pluginId, title: text(each.title) || text(data.title) || each.pluginId, icon: /^[a-z0-9-]+$/.test(icon) ? icon : '', render: render as () => unknown, children }]
    })
    .sort((a, b) => {
      const order = (key: string) => all.find(each => each.id === key)?.order ?? 0
      return order(a.key) - order(b.key) || a.title.localeCompare(b.title)
    })
}

/** Hermes Desktop's link to a plugin's settings page, which `host.navigate` takes. */
export function pluginSettingsHref(plugin?: string, page?: string): string {
  const query = new URLSearchParams({ tab: 'plugins' })
  if (plugin) {
    query.set('plugin', plugin)
    if (page) query.set('ppage', page)
  }
  return `/settings?${query}`
}

export interface PluginSettingsTarget {
  plugin: string
  page: string
}

/** What a `/settings?tab=plugins…` path asks for, or null for any other path. */
export function pluginSettingsTarget(path: string): PluginSettingsTarget | null {
  const [pathname, query = ''] = path.split('?', 2)
  if (pathname !== '/settings') return null
  const params = new URLSearchParams(query)
  if (params.get('tab') !== 'plugins') return null
  return { plugin: params.get('plugin') ?? '', page: params.get('ppage') ?? '' }
}

/** The entry a target names: that plugin's first page, or the first there is when it names none. */
export function entryFor(entries: readonly PluginSettingsEntry[], target: PluginSettingsTarget): PluginSettingsEntry | null {
  return (target.plugin ? entries.find(each => each.pluginId === target.plugin) : entries[0]) ?? null
}

/** An ask to open a plugin's settings page, taken once by Settings (a plugin's `host.navigate`, a row's gear). */
export const $pluginSettingsRequest = atom<(PluginSettingsTarget & { n: number }) | null>(null)
let asks = 0
export function openPluginSettings(target: PluginSettingsTarget): void {
  $pluginSettingsRequest.set({ ...target, n: ++asks })
}

/**
 * The page the waiting ask opens, taken once: Settings is drawn afresh on every return to it and must not open the
 * page again. An ask that names a plugin with no page is dropped too, or the page would open by itself whenever that
 * plugin next registered one.
 */
export function takePluginSettingsRequest(entries: readonly PluginSettingsEntry[]): { key: string; sub: string } | null {
  const ask = $pluginSettingsRequest.get()
  if (!ask) return null
  $pluginSettingsRequest.set(null)
  const entry = entryFor(entries, ask)
  return entry ? { key: entry.key, sub: ask.page } : null
}
