import { describe, expect, it } from 'vitest'
import type { Contribution } from '../src/renderer/src/plugins/contributions'
import { $pluginSettingsRequest, SETTINGS_PLUGINS_AREA, entryFor, openPluginSettings, pluginSettingsHref, pluginSettingsPages, pluginSettingsTarget, takePluginSettingsRequest } from '../src/renderer/src/plugins/settingsPages'

const page = (pluginId: string, id: string, extra: Partial<Contribution> = {}, data: Record<string, unknown> = {}): Contribution => ({
  id: `${pluginId}:settings:${id}`,
  pluginId,
  source: `plugin:${pluginId}`,
  area: SETTINGS_PLUGINS_AREA,
  render: () => id,
  data,
  ...extra
})

describe("plugins' settings pages", () => {
  it('lists each page with its title, icon and sub-pages, by order and then by title', () => {
    const all = [
      page('wiki', 'main', { title: 'Wiki' }, { icon: 'book', children: [{ id: 'about', title: 'About', render: () => 'a' }, { id: 'raw', render: () => 'r' }, { id: 'no-render' }, null] }),
      page('tides', 'main', { title: ' Tide Table ' }, { icon: 'not a codicon!' }),
      page('first', 'main', { order: -1 }),
      // A page with nothing to draw, a page that is turned off, and a contribution to another area are left out.
      page('empty', 'main', { render: undefined }),
      page('off', 'main', { enabled: false }),
      { ...page('other', 'main'), area: 'routes' }
    ]
    const entries = pluginSettingsPages(all)
    expect(entries.map(each => each.pluginId)).toEqual(['first', 'tides', 'wiki'])
    expect(entries[0]!.title).toBe('first')
    expect(entries[1]).toMatchObject({ key: 'tides:settings:main', title: 'Tide Table', icon: '', children: [] })
    expect(entries[2]!.icon).toBe('book')
    expect(entries[2]!.children.map(each => [each.id, each.title])).toEqual([['about', 'About'], ['raw', 'raw']])
  })

  it('takes a page whose render sits in its data, as `registerSettingsPage` passes it', () => {
    const entries = pluginSettingsPages([page('a', 'main', { render: undefined }, { title: 'From data', render: () => 'x' })])
    expect(entries).toHaveLength(1)
    expect(entries[0]!.title).toBe('From data')
    expect(entries[0]!.render()).toBe('x')
  })

  it("spells Hermes Desktop's link to a settings page, and reads it back", () => {
    expect(pluginSettingsHref()).toBe('/settings?tab=plugins')
    expect(pluginSettingsHref('tides')).toBe('/settings?tab=plugins&plugin=tides')
    expect(pluginSettingsHref('tides', 'about')).toBe('/settings?tab=plugins&plugin=tides&ppage=about')
    expect(pluginSettingsTarget(pluginSettingsHref('tides', 'about'))).toEqual({ plugin: 'tides', page: 'about' })
    expect(pluginSettingsTarget('/settings?tab=plugins')).toEqual({ plugin: '', page: '' })
    // Any other path is not a plugin's settings page.
    expect(pluginSettingsTarget('/settings?tab=appearance')).toBeNull()
    expect(pluginSettingsTarget('/settings')).toBeNull()
    expect(pluginSettingsTarget('/tide-table?tab=plugins')).toBeNull()
  })

  it('opens the plugin a link names, the first page when it names none, and nothing for a plugin without one', () => {
    const entries = pluginSettingsPages([page('wiki', 'main', { title: 'Wiki' }), page('tides', 'main', { title: 'Tides' })])
    expect(entryFor(entries, { plugin: 'wiki', page: '' })?.pluginId).toBe('wiki')
    expect(entryFor(entries, { plugin: '', page: '' })?.pluginId).toBe('tides')
    expect(entryFor(entries, { plugin: 'gone', page: '' })).toBeNull()
    expect(entryFor([], { plugin: '', page: '' })).toBeNull()
  })

  it('takes an ask once, and drops one that names a plugin with no page', () => {
    const entries = pluginSettingsPages([page('wiki', 'main', { title: 'Wiki' })])
    openPluginSettings({ plugin: 'wiki', page: 'sync' })
    expect(takePluginSettingsRequest(entries)).toEqual({ key: 'wiki:settings:main', sub: 'sync' })
    expect(takePluginSettingsRequest(entries)).toBeNull()

    openPluginSettings({ plugin: 'gone', page: '' })
    expect(takePluginSettingsRequest(entries)).toBeNull()
    // Dropped, not left waiting for that plugin to register a page some day.
    expect($pluginSettingsRequest.get()).toBeNull()
  })
})
