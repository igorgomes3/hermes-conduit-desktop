import { describe, expect, it } from 'vitest'
import type { Contribution } from '../src/renderer/src/plugins/contributions'
import { barBadge, barItems, barStep } from '../src/renderer/src/plugins/barItems'

const item = (id: string, area: string, data: Record<string, unknown> = {}, extra: Partial<Contribution> = {}): Contribution => ({ id, pluginId: id.split(':')[0]!, source: 'plugin:x', area, data, ...extra })

describe("plugins' status bar and title bar items", () => {
  it('lists title bar items first, then the status bar, each area in its own order', () => {
    const all = [
      item('a:status', 'statusBar.right', { label: 'Right' }),
      item('a:left', 'statusBar.left', { label: 'Left' }, { order: 2 }),
      item('b:left', 'statusBar.left', { label: 'First left' }, { order: 1 }),
      item('a:tool', 'titleBar.right', { label: 'Tool' }),
      item('a:center', 'titleBar.center', { label: 'Center' }),
      item('a:page', 'routes', { label: 'Not a bar item' })
    ]
    expect(barItems(all).map(each => each.key)).toEqual(['a:center', 'a:tool', 'b:left', 'a:left', 'a:status'])
  })

  it('leaves out a hidden item, one whose plugin is off, one whose `when` says no, and one with nothing to show', () => {
    const all = [
      item('a:hidden', 'statusBar.left', { label: 'Hidden', hidden: true }),
      item('a:off', 'statusBar.left', { label: 'Off' }, { enabled: false }),
      item('a:when', 'statusBar.left', { label: 'Not now' }, { when: () => false }),
      item('a:empty', 'statusBar.left', {}),
      item('a:named', 'statusBar.left', { title: 'Only a title' }),
      item('a:drawn', 'statusBar.left', {}, { render: () => 'x' })
    ]
    expect(barItems(all).map(each => each.key)).toEqual(['a:named', 'a:drawn'])
  })

  it("reads an item's parts, and opens only an http(s) address outside", () => {
    const run = () => {}
    const [one, two] = barItems([
      item('a:one', 'statusBar.right', {
        label: 'Tides',
        detail: '10:31',
        title: ' Open ',
        badge: 2.7,
        onSelect: run,
        to: '/tide-table',
        href: 'javascript:alert(1)',
        menuItems: [{ id: 'read', label: 'Read', onSelect: run, checked: true }, { id: 'gone', label: 'Gone', hidden: true }, { id: 'site', label: 'Site', href: 'https://example.com/a' }, { id: 'file', label: 'File', href: 'file:///etc/passwd' }, { label: 'No id' }, null],
        menuContent: 'a panel'
      }),
      item('a:two', 'titleBar.left', { label: 'Off', disabled: true, badge: -1, href: 'https://example.com' })
    ])
    expect(two).toMatchObject({ key: 'a:one', label: 'Tides', detail: '10:31', title: 'Open', badge: 2, to: '/tide-table', href: '', disabled: false })
    expect(two!.run).toBe(run)
    expect(two!.menu.map(line => [line.id, line.href, line.checked])).toEqual([['read', '', true], ['site', 'https://example.com/a', false], ['file', '', false]])
    expect(two!.menuContent?.(() => {})).toBe('a panel')
    expect(one).toMatchObject({ key: 'a:two', disabled: true, badge: 0, href: 'https://example.com' })
    expect(barBadge([one!, two!])).toBe(2)
  })

  it("does an item's own step first, then its path, then its address, and nothing when it is disabled", () => {
    const run = () => {}
    expect(barStep({ run, to: '/x', href: 'https://e.com', disabled: false })).toBe('run')
    expect(barStep({ to: '/x', href: 'https://e.com', disabled: false })).toBe('to')
    expect(barStep({ to: '', href: 'https://e.com', disabled: false })).toBe('href')
    expect(barStep({ to: '', href: '', disabled: false })).toBeNull()
    expect(barStep({ run, to: '/x', href: '', disabled: true })).toBeNull()
    // A path Conduit has nowhere to take is no step: the address is next, and with neither the row does nothing.
    const nowhere = () => false
    expect(barStep({ to: '/agents', href: 'https://e.com', disabled: false }, nowhere)).toBe('href')
    expect(barStep({ to: '/agents', href: '', disabled: false }, nowhere)).toBeNull()
    expect(barStep({ run, to: '/agents', href: '', disabled: false }, nowhere)).toBe('run')
  })
})
