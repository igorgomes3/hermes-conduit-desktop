/**
 * The panes Hermes Desktop plugins register (`panes`). Hermes Desktop tiles
 * them in a layout tree the user drags about; Conduit has one place beside a
 * chat, its side panel, so each pane is a tab there, after Conduit's own,
 * whatever side its `placement` names. No React here.
 */
import { atom, computed, type ReadableAtom } from 'nanostores'
import { contributionsIn, type Contribution } from './contributions'

const PANES_AREA = 'panes'

export interface PluginPane {
  /** The contribution's id, `<plugin id>:<its own id>`: also the id `host.paneVisibility` takes. */
  key: string
  pluginId: string
  title: string
  render: () => unknown
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Every pane of the plugins that are on, by `order` and then by title; one with nothing to draw is left out. */
export function pluginPanes(all: readonly Contribution[]): PluginPane[] {
  return contributionsIn(all, PANES_AREA)
    .flatMap((each): (PluginPane & { order: number })[] => {
      const data = (each.data && typeof each.data === 'object' ? each.data : {}) as Record<string, unknown>
      if (data.hidden) return []
      const render = typeof each.render === 'function' ? each.render : typeof data.render === 'function' ? data.render : null
      if (!render) return []
      return [{ key: each.id, pluginId: each.pluginId, title: text(each.title) || text(data.title) || each.pluginId, render: render as () => unknown, order: each.order ?? 0 }]
    })
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
    .map(({ order: _order, ...pane }) => pane)
}

/** A pane's tab in the side panel, as the panel's tabs are named. */
export type PaneTab = `pane:${string}`
export const paneTab = (key: string): PaneTab => `pane:${key}`
/** The pane a tab stands for, or null for one of Conduit's own tabs. */
export const paneOfTab = (tab: string | null | undefined): string | null => (tab?.startsWith('pane:') ? tab.slice(5) : null)

/** The pane on screen, by its key: the side panel sets it, a plugin reads it through `host.paneVisibility`. */
export const $shownPane = atom<string | null>(null)
/** False while another section covers the chats: the side panel stays mounted behind it, but nothing of it is on screen. */
export const $chatsOnScreen = atom(true)

// One small atom per pane id ever asked about, kept for the window's life: a plugin may hold the atom past its own unload.
const visible = new Map<string, ReadableAtom<boolean>>()
/** `host.paneVisibility`: true while that pane is the side panel's shown tab and the chats are the section shown. Kept per id, so a call while drawing is safe. */
export function paneVisibility(id: string): ReadableAtom<boolean> {
  let seen = visible.get(id)
  if (!seen) {
    seen = computed([$shownPane, $chatsOnScreen], (shown, onScreen) => onScreen && shown === id)
    visible.set(id, seen)
  }
  return seen
}
