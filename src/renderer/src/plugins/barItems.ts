/**
 * What Hermes Desktop plugins put in Hermes' status bar and title bar
 * (`statusBar.left|right`, `titleBar.left|center|right`). Conduit has neither
 * bar, so they are listed together behind one button at the rail's foot,
 * title bar items first, each area in its own order. No React here.
 */
import { contributionsIn, type Contribution } from './contributions'

/** In the order they are listed. */
export const BAR_AREAS = ['titleBar.left', 'titleBar.center', 'titleBar.right', 'statusBar.left', 'statusBar.right'] as const

export interface BarMenuLine {
  id: string
  label: string
  title: string
  disabled: boolean
  checked: boolean
  run?: () => void
  to: string
  href: string
}

export interface BarItem {
  /** The contribution's id: `<plugin id>:<its own id>`. */
  key: string
  pluginId: string
  area: string
  /** A piece the plugin draws itself; then nothing else of the item is used. */
  render?: () => unknown
  /** What the plugin gave, drawn as React children: text, or an element of its own. */
  label: unknown
  detail: unknown
  icon: unknown
  title: string
  disabled: boolean
  /** A count on the item (unread, waiting); 0 for none. */
  badge: number
  run?: (modifiers: { shiftKey: boolean }) => void
  /** A path for `host.navigate`, or an http(s) address to open outside. */
  to: string
  href: string
  menu: BarMenuLine[]
  /** A panel the plugin draws when the item is opened; given `close`. */
  menuContent?: (close: () => void) => unknown
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const call = <T extends unknown[]>(value: unknown): ((...args: T) => void) | undefined => (typeof value === 'function' ? (value as (...args: T) => void) : undefined)
/** Only an address a browser opens: a plugin's `href` never runs script or opens a file. */
const outside = (value: unknown): string => (/^https?:\/\//i.test(text(value)) ? text(value) : '')

function menuLines(value: unknown): BarMenuLine[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((line: Record<string, unknown> | null) => {
    if (!line || typeof line !== 'object' || line.hidden || !text(line.id) || !text(line.label)) return []
    return [
      {
        id: text(line.id),
        label: text(line.label),
        title: text(line.title),
        disabled: !!line.disabled,
        checked: !!line.checked,
        run: call<[]>(line.onSelect),
        to: text(line.to),
        href: outside(line.href)
      }
    ]
  })
}

/** Every bar item of the plugins that are on, hidden ones and ones with nothing to show left out. */
export function barItems(all: readonly Contribution[]): BarItem[] {
  return BAR_AREAS.flatMap(area =>
    contributionsIn(all, area).flatMap((each): BarItem[] => {
      const data = (each.data && typeof each.data === 'object' ? each.data : {}) as Record<string, unknown>
      if (data.hidden) return []
      const render = typeof each.render === 'function' ? (each.render as () => unknown) : typeof data.render === 'function' ? (data.render as () => unknown) : undefined
      const content = data.menuContent
      const item: BarItem = {
        key: each.id,
        pluginId: each.pluginId,
        area,
        render,
        label: data.label ?? null,
        detail: data.detail ?? null,
        icon: data.icon ?? null,
        title: text(data.title) || text(each.title),
        disabled: !!data.disabled,
        badge: typeof data.badge === 'number' && data.badge > 0 ? Math.floor(data.badge) : 0,
        run: call<[{ shiftKey: boolean }]>(data.onSelect),
        to: text(data.to),
        href: outside(data.href),
        menu: menuLines(data.menuItems),
        menuContent: typeof content === 'function' ? (content as (close: () => void) => unknown) : content != null ? () => content : undefined
      }
      // Nothing to draw and nothing to name it by: left out, not listed as an empty row.
      if (!item.render && item.label == null && item.icon == null && !item.title) return []
      return [item]
    })
  )
}

/** The count on the rail's button: every item's badge together. */
export function barBadge(items: readonly BarItem[]): number {
  return items.reduce((sum, each) => sum + each.badge, 0)
}

/**
 * What picking an item or a menu line does, in Hermes' order: its own handler, else its path, else its address.
 * `goes` says whether Conduit has somewhere to take a path (a plugin's page, a plugin's settings page): a path into
 * one of Hermes Desktop's own screens goes nowhere here, so it is no step, and the row is drawn as one that does nothing.
 */
export function barStep(target: { run?: unknown; to: string; href: string; disabled: boolean }, goes: (to: string) => boolean = () => true): 'run' | 'to' | 'href' | null {
  if (target.disabled) return null
  return target.run ? 'run' : target.to && goes(target.to) ? 'to' : target.href ? 'href' : null
}
