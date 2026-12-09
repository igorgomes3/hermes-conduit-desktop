// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import type { Contribution } from '../src/renderer/src/plugins/contributions'
import { $chatsOnScreen, $shownPane, paneOfTab, paneTab, paneVisibility, pluginPanes } from '../src/renderer/src/plugins/panes'
import { readBotPanelTab, writeBotPanelTab } from '../src/renderer/src/state/botPanelTab'

const pane = (id: string, extra: Partial<Contribution> = {}, data: Record<string, unknown> = {}): Contribution => ({
  id,
  pluginId: id.split(':')[0]!,
  source: 'plugin:x',
  area: 'panes',
  render: () => id,
  data,
  ...extra
})

describe("plugins' panes", () => {
  it('lists every pane by its order and then its title, whatever side Hermes Desktop would put it on', () => {
    const all = [
      pane('b:log', { title: 'Log', order: 2 }, { placement: 'bottom', dock: { pane: 'workspace', pos: 'bottom' } }),
      pane('a:zebra', { title: 'Zebra' }, { placement: 'left' }),
      pane('a:alpha', { title: 'Alpha' }, { placement: 'right', width: '260px' }),
      pane('a:page', { area: 'routes', title: 'Not a pane' })
    ]
    expect(pluginPanes(all).map(each => [each.key, each.title])).toEqual([
      ['a:alpha', 'Alpha'],
      ['a:zebra', 'Zebra'],
      ['b:log', 'Log']
    ])
  })

  it('leaves out a hidden pane, one whose plugin is off, one whose `when` says no, and one with nothing to draw', () => {
    const all = [
      pane('a:hidden', {}, { hidden: true }),
      pane('a:off', { enabled: false }),
      pane('a:when', { when: () => false }),
      pane('a:empty', { render: undefined }),
      pane('a:kept', { render: undefined }, { render: () => 'drawn from its data', title: 'Kept' })
    ]
    expect(pluginPanes(all).map(each => [each.key, each.title, each.render()])).toEqual([['a:kept', 'Kept', 'drawn from its data']])
  })

  it('names a pane by its plugin when it gives no title', () => {
    expect(pluginPanes([pane('tides:log')])[0]?.title).toBe('tides')
  })

  it("spells a pane's tab and reads it back, and takes none of Conduit's own tabs for one", () => {
    expect(paneTab('tides:log')).toBe('pane:tides:log')
    expect(paneOfTab('pane:tides:log')).toBe('tides:log')
    expect(paneOfTab('files')).toBeNull()
    expect(paneOfTab(null)).toBeNull()
  })

  it('tells a plugin whether its pane is the one on screen', () => {
    const seen = paneVisibility('tides:log')
    expect(paneVisibility('tides:log')).toBe(seen)
    expect(seen.get()).toBe(false)
    $shownPane.set('tides:log')
    expect(seen.get()).toBe(true)
    expect(paneVisibility('tides:other').get()).toBe(false)
    // Another section covers the chats: drawn still, but not on screen.
    $chatsOnScreen.set(false)
    expect(seen.get()).toBe(false)
    $chatsOnScreen.set(true)
    expect(seen.get()).toBe(true)
    $shownPane.set(null)
    expect(seen.get()).toBe(false)
  })
})

describe("a bot's kept side panel tab", () => {
  beforeEach(() => localStorage.clear())

  it("keeps a plugin's pane as it keeps Conduit's own tabs, and reads nothing from a bare prefix", () => {
    writeBotPanelTab('host\ndefault', paneTab('tides:log'))
    expect(readBotPanelTab('host\ndefault')).toBe('pane:tides:log')
    localStorage.setItem('conduit.panelTabByBot', JSON.stringify({ 'host\ndefault': 'pane:' }))
    expect(readBotPanelTab('host\ndefault')).toBeUndefined()
  })
})
