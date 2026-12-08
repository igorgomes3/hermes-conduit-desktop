// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Desktop issue 1244: the open chat's ⋯ menu has the chat list row's lines, in its order.
const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

const http = vi.fn()
const rpc = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args), rpc: (...args: unknown[]) => rpc(...args) },
  shownHostHttp: () => async (...args: unknown[]) => http(...args)
}))

const tellSpy = vi.fn()
let askAnswer: boolean | undefined
vi.mock('../src/renderer/src/state/dialogs', async importOriginal => {
  const original = await importOriginal<Record<string, unknown> & { ask: (...args: unknown[]) => Promise<boolean> }>()
  return {
    ...original,
    tell: (...args: unknown[]) => tellSpy(...args),
    ask: (...args: unknown[]) => (askAnswer === undefined ? original.ask(...args) : Promise.resolve(askAnswer))
  }
})

interface Item {
  key: string
  label: string
  onClick?: () => void
}
type Row = { id: string; title: string; profile?: string; pinned: boolean; activeAt: number }
const row: Row = { id: '20261204_101500_ab12cd', title: 'Trip plan', profile: 'writer', pinned: false, activeAt: Date.now() }
const noop = () => {}
let host: HTMLDivElement
let root: Root | undefined
let copies: string[]
let slow: boolean
let release: (() => void) | null

const load = async <T>(file: string) => (await import(/* @vite-ignore */ `../src/renderer/src/${file}`)) as T
const more = () => host.querySelector<HTMLButtonElement>('button[aria-label="More"]')
const labels = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(el => el.textContent?.trim() ?? '')
const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === label)
const click = (el: Element | null | undefined) => act(() => el!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const settle = () => act(async () => void (await Promise.resolve().then(() => Promise.resolve()).then(() => Promise.resolve())))
const withoutArrow = (list: string[]) => list.map(label => label.replace(/ ›$/, ''))

beforeEach(() => {
  askAnswer = undefined
  copies = []
  slow = false
  release = null
  localStorage.clear()
  http.mockReset()
  tellSpy.mockReset()
  rpc.mockReset()
  http.mockImplementation(async (method: string, path: string) => (method === 'GET' && path.includes('done') ? { done: [] } : method === 'GET' && path.includes('mute') ? { chats: [] } : {}))
  rpc.mockResolvedValue({})
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'linux', httpOutcome: async () => ({ ok: true, result: {} }) }
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        if (slow) await new Promise<void>(resolve => (release = resolve))
        copies.push(text)
      }
    }
  })
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
  host.remove()
})

async function mount(component: unknown, props: Record<string, unknown> = {}) {
  root = createRoot(host)
  act(() => root!.render(createElement(component as never, props as never)))
  await settle()
}

/** A chat header drawing `menu`, the way the open chat's header does. */
async function header(menu: Item[] | undefined, extra: Record<string, unknown> = {}) {
  const { ChatHeader } = await load<{ ChatHeader: unknown }>('components/ChatHeader.tsx')
  await mount(ChatHeader, { title: row.title, menu, ...extra })
}

/** The pop-up window's menu: the hook the chat window calls, drawn in its header. */
async function popup(extra: Record<string, unknown> = {}) {
  const { useWindowChatMenu } = await load<{ useWindowChatMenu: (chat: Record<string, unknown>) => Item[] | undefined }>('state/useWindowChatMenu.ts')
  const { ChatHeader } = await load<{ ChatHeader: unknown }>('components/ChatHeader.tsx')
  const Popup = (props: Record<string, unknown>) =>
    createElement(ChatHeader as never, { title: row.title, menu: useWindowChatMenu({ id: row.id, profile: row.profile, title: row.title, host: 'h', connected: true, setFolder: async () => {}, on: true, onRenamed: noop, ...props }) } as never)
  await mount(Popup, extra)
}

describe('the open chat’s menu and the chat list row’s menu (main window)', () => {
  /** The chat list's props for `listRow`, every row step passed. */
  const listProps = (listRow: Row, listExtra: Record<string, unknown>) => ({
    rows: [listRow],
    error: null,
    selectedId: null,
    runningIds: new Set(),
    onSelect: noop,
    onNewChat: noop,
    onOpenBeside: noop,
    canOpenBeside: () => true,
    onOpenInTab: noop,
    onOpenInWindow: noop,
    onArchive: async () => true,
    onPin: async () => true,
    marks: { stars: [], seen: {}, baseline: Date.now() + 60_000, unread: [] },
    onStar: noop,
    isDone: () => false,
    onDone: noop,
    muteOf: () => null,
    onMute: noop,
    categories: { categories: { order: [], chats: {} }, file: noop },
    onToggleRead: noop,
    onRename: noop,
    moveTargets: async () => [],
    onMove: noop,
    onExport: noop,
    onDelete: noop,
    ...listExtra
  })
  /** The list's right-click menu for `listRow`, and the header menu built from `steps`, both as labels. */
  async function bothMenus(listRow: Row, listExtra: Record<string, unknown>, steps: Record<string, unknown>) {
    const { ChatList } = await load<{ ChatList: unknown }>('components/ChatList.tsx')
    const { chatMenuItems } = await load<{ chatMenuItems: (row: Row, steps: Record<string, unknown>) => Item[] }>('state/chatMenu.ts')
    await mount(ChatList, listProps(listRow, listExtra))
    act(() => host.querySelector<HTMLButtonElement>('.row-more')!.click())
    const fromList = withoutArrow(labels())
    act(() => root!.unmount())
    root = undefined
    await header(chatMenuItems(listRow, steps))
    click(more())
    return { fromList, fromHeader: withoutArrow(labels()) }
  }
  it('says in the list menu’s line that a move landed, since the row stays where it is', async () => {
    const { ChatList } = await load<{ ChatList: unknown }>('components/ChatList.tsx')
    const onMove = vi.fn(async () => true)
    await mount(ChatList, listProps(row, { moveTargets: async () => [{ id: 'p1', title: 'Garden', path: '/garden' }], onMove }))
    act(() => host.querySelector<HTMLButtonElement>('.row-more')!.click())
    click(item('Move to Project ›'))
    await settle()
    click(item('Garden'))
    await settle()
    expect(onMove).toHaveBeenCalledWith(row, { id: 'p1', title: 'Garden', path: '/garden' })
    expect(labels()).toContain('Moved to Garden')
  })

  it('says in the line when the move failed, a rejected one too', async () => {
    const { ChatList } = await load<{ ChatList: unknown }>('components/ChatList.tsx')
    for (const onMove of [vi.fn(async () => false), vi.fn(async () => Promise.reject(new Error('gone')))]) {
      await mount(ChatList, listProps(row, { moveTargets: async () => [{ id: 'p1', title: 'Garden', path: '/garden' }], onMove }))
      act(() => host.querySelector<HTMLButtonElement>('.row-more')!.click())
      click(item('Move to Project ›'))
      await settle()
      click(item('Garden'))
      await settle()
      expect(labels()).toContain('Couldn’t move')
      act(() => root!.unmount())
      root = undefined
    }
  })

  // Every step a caller can pass, as the main window passes them for the open chat's row.
  const everyStep = {
    openBeside: noop,
    openInTab: noop,
    openInWindow: { shown: false, open: noop },
    archive: noop,
    pin: noop,
    star: { on: false, toggle: noop },
    done: { on: false, toggle: noop },
    mute: { now: null, set: noop },
    category: { names: [], current: null, file: noop, create: noop },
    read: { unread: false, toggle: noop },
    rename: noop,
    move: { targets: async () => [], to: noop },
    copy: async () => true,
    exportChat: noop,
    remove: noop
  }

  it('list the same lines in the same order for the same chat', async () => {
    const { fromList, fromHeader } = await bothMenus(row, {}, everyStep)
    expect(fromHeader).toEqual(fromList)
    expect(fromList).toHaveLength(16)
    expect(fromList.slice(-4)).toEqual(['Copy Session ID', 'Copy Session Reference', 'Export Chat…', 'Delete'])
  })

  it('list the same lines when the chat is pinned, starred, done, muted, unread and has a window', async () => {
    const key = `${row.profile}\t${row.id}`
    const { fromList, fromHeader } = await bothMenus(
      { ...row, pinned: true },
      {
        marks: { stars: [key], seen: {}, baseline: Date.now() + 60_000, unread: [key] },
        isDone: () => true,
        muteOf: () => ({ until: null }),
        windowIds: [row.id]
      },
      {
        ...everyStep,
        // The main window leaves Open in New Tab out for a chat that has a window.
        openInTab: undefined,
        openInWindow: { shown: true, open: noop },
        star: { on: true, toggle: noop },
        done: { on: true, toggle: noop },
        mute: { now: { ids: [row.id], until: null }, set: noop },
        read: { unread: true, toggle: noop }
      }
    )
    expect(fromHeader).toEqual(fromList)
    for (const label of ['Show Window', 'Unpin', 'Unstar', 'Mark as Not Done', 'Unmute Notifications', 'Mark as read']) expect(fromList).toContain(label)
  })
})

describe('the folded header’s menu', () => {
  const newWindow = { label: 'Open in New Window', onClick: noop }
  it('shows Open in New Window once when the chat’s menu has the line too', async () => {
    const { chatMenuItems } = await load<{ chatMenuItems: (row: Row, steps: Record<string, unknown>) => Item[] }>('state/chatMenu.ts')
    // happy-dom measures 0 px: the header is folded.
    await header(chatMenuItems(row, { openInWindow: { shown: false, open: noop }, rename: noop }), { newWindow })
    click(more())
    expect(labels().filter(label => label === 'Open in New Window')).toHaveLength(1)
    expect(labels()).toEqual(['Open in New Window', 'Rename'])
  })

  it('still shows the button’s line when the chat’s menu has no such line', async () => {
    const { chatMenuItems } = await load<{ chatMenuItems: (row: Row, steps: Record<string, unknown>) => Item[] }>('state/chatMenu.ts')
    await header(chatMenuItems(row, { rename: noop }), { newWindow })
    click(more())
    expect(labels()).toEqual(['Open in New Window', 'Rename'])
  })
})

describe('Category from the open chat’s header', () => {
  it('files the chat under a category and takes it out again', async () => {
    localStorage.setItem('conduit.chatCategories.h', JSON.stringify({ order: ['Work'], chats: { default: { other: 'Work' } } }))
    const { useChatCategories } = await load<{ useChatCategories: (host: string, connected: boolean, http: unknown) => { categories: unknown; file: unknown } }>('state/chatCategories.ts')
    const { categoryStep, chatMenuItems } = await load<{
      categoryStep: (control: unknown, row: Row, ask: () => Promise<string>) => unknown
      chatMenuItems: (row: Row, steps: Record<string, unknown>) => Item[]
    }>('state/chatMenu.ts')
    const { ChatHeader } = await load<{ ChatHeader: unknown }>('components/ChatHeader.tsx')
    const Main = () => {
      const control = useChatCategories('h', false, http)
      return createElement(ChatHeader as never, { title: row.title, menu: chatMenuItems(row, { category: categoryStep(control, row, async () => '') }) } as never)
    }
    await mount(Main)
    click(more())
    click(item('Category ›'))
    await settle()
    expect(labels()).toEqual(['‹ Category', 'Work', 'New Category…'])
    click(item('Work'))
    expect(JSON.parse(localStorage.getItem('conduit.chatCategories.h')!).chats.writer).toEqual({ [row.id]: 'Work' })
    click(more())
    click(item('Category ›'))
    await settle()
    expect(labels()).toEqual(['‹ Category', '✓ Work', 'New Category…', 'Remove from Category'])
    click(item('Remove from Category'))
    expect(JSON.parse(localStorage.getItem('conduit.chatCategories.h')!).chats.writer).toBeUndefined()
  })
})

describe('the menu of a chat in a window of its own', () => {
  it('has the row’s lines the window can act on, in the list’s order', async () => {
    await popup()
    click(more())
    // Open Beside, Open in New Tab, Open in New Window, Archive, Pin, Star and Mark as unread are left out here.
    expect(withoutArrow(labels())).toEqual(['Mark as Done', 'Mute Notifications', 'Category', 'Rename', 'Move to Project', 'Copy Session ID', 'Copy Session Reference', 'Export Chat…', 'Delete'])
  })

  it('files the chat under a category from the window’s header', async () => {
    localStorage.setItem('conduit.chatCategories.h', JSON.stringify({ order: ['Work'], chats: { default: { other: 'Work' } } }))
    await popup()
    click(more())
    click(item('Category ›'))
    await settle()
    click(item('Work'))
    expect(JSON.parse(localStorage.getItem('conduit.chatCategories.h')!).chats.writer).toEqual({ [row.id]: 'Work' })
  })

  it('lists the profile’s projects as Move to Project targets', async () => {
    rpc.mockResolvedValue({ projects: [{ id: 'p1', title: 'Garden', path: '/garden' }] })
    await popup()
    click(more())
    click(item('Move to Project ›'))
    await settle()
    expect(rpc).toHaveBeenCalledWith('projects.tree', { preview_limit: 0, profile: 'writer' })
    expect(labels()).toContain('Garden')
  })

  it('shows the chat’s own project checked and inert in Move to Project', async () => {
    rpc.mockResolvedValue({ projects: [{ id: 'p1', title: 'Garden', path: '/garden' }, { id: 'p2', title: 'Shed', path: '/shed' }] })
    const moved: string[] = []
    await popup({ cwd: '/garden/', setFolder: async (to: string) => void moved.push(to) })
    click(more())
    click(item('Move to Project ›'))
    await settle()
    expect(labels()).toEqual(expect.arrayContaining(['✓ Garden', 'Shed']))
    click(item('✓ Garden'))
    await settle()
    expect(moved).toEqual([])
    expect(localStorage.getItem('conduit.chat-folder-moved')).toBeNull()
  })

  it('moves the chat through the window’s setFolder, so its folder follows, and tells the other windows', async () => {
    rpc.mockResolvedValue({ projects: [{ id: 'p1', title: 'Garden', path: '/garden' }] })
    const { useState } = await import('react')
    const moved: string[] = []
    const { useWindowChatMenu } = await load<{ useWindowChatMenu: (chat: Record<string, unknown>) => Item[] | undefined }>('state/useWindowChatMenu.ts')
    const { ChatHeader } = await load<{ ChatHeader: unknown }>('components/ChatHeader.tsx')
    // The window: its chat's cwd is what the composer's folder chip draws.
    const Window = () => {
      const [cwd, setCwd] = useState('/old')
      const menu = useWindowChatMenu({
        id: row.id, profile: row.profile, title: row.title, host: 'h', connected: true, on: true, onRenamed: noop,
        setFolder: async (to: string) => {
          moved.push(to)
          setCwd(to)
        }
      })
      return createElement('div', null, createElement(ChatHeader as never, { title: row.title, menu } as never), createElement('span', { id: 'chip' }, cwd))
    }
    await mount(Window)
    expect(host.querySelector('#chip')!.textContent).toBe('/old')
    click(more())
    click(item('Move to Project ›'))
    await settle()
    click(item('Garden'))
    await settle()
    expect(moved).toEqual(['/garden'])
    expect(host.querySelector('#chip')!.textContent).toBe('/garden')
    expect(localStorage.getItem('conduit.chat-folder-moved')).not.toBeNull()
    expect(rpc).not.toHaveBeenCalledWith('session.workspace.move', expect.anything())
    expect(tellSpy).not.toHaveBeenCalled()
  })

  it('says so, and tells no other window, when Hermes refuses the move', async () => {
    rpc.mockResolvedValue({ projects: [{ id: 'p1', title: 'Garden', path: '/garden' }] })
    await popup({ setFolder: async () => Promise.reject(new Error('busy')) })
    click(more())
    click(item('Move to Project ›'))
    await settle()
    click(item('Garden'))
    await settle()
    expect(tellSpy).toHaveBeenCalledWith('Couldn’t move “Trip plan” to Garden: busy')
    expect(localStorage.getItem('conduit.chat-folder-moved')).toBeNull()
  })

  it('reads the Done and mute marks again when the window gets focus', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await popup()
      click(more())
      expect(labels()).toContain('Mark as Done')
      expect(withoutArrow(labels())).toContain('Mute Notifications')
      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      // Done and muted from another window, a while later.
      http.mockImplementation(async (method: string, path: string) =>
        method === 'GET' && path.includes('done')
          ? { done: [{ ids: [row.id], at: 1, by: 'user' }] }
          : method === 'GET' && path.includes('mute')
            ? { chats: [{ session_ids: [row.id], until: null }] }
            : {}
      )
      vi.setSystemTime(Date.now() + 60_000)
      act(() => window.dispatchEvent(new Event('focus')))
      await settle()
      click(more())
      expect(labels()).toContain('Mark as Not Done')
      expect(labels()).toContain('Unmute Notifications')
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a deleted chat’s saved Pinned place by its lineage root, here and in the combined order (desktop#1467)', async () => {
    const root = 'root_compacted'
    localStorage.setItem('conduit.pinnedChatOrder.h', JSON.stringify({ byProfile: { writer: ['other', root] }, mixed: [] }))
    localStorage.setItem('conduit.combinedPinnedChatOrder', JSON.stringify([`h\u001fwriter\u001f${root}`, 'far\u001fdefault\u001fx']))
    const closed = vi.spyOn(window, 'close').mockImplementation(() => {})
    askAnswer = true
    await popup({ lineageRoot: root })
    click(more())
    click(item('Delete'))
    await settle()
    await settle()
    expect(JSON.parse(localStorage.getItem('conduit.pinnedChatOrder.h')!).byProfile.writer).toEqual(['other'])
    expect(JSON.parse(localStorage.getItem('conduit.combinedPinnedChatOrder')!)).toEqual(['far\u001fdefault\u001fx'])
    expect(http).toHaveBeenCalledWith('PUT', expect.stringContaining('conduit-prefs'), expect.objectContaining({ changes: { 'chats.pinned_order': ['other'] } }))
    closed.mockRestore()
  })

  it('reads no categories, Done or mute for a window that has no menu', async () => {
    await popup({ on: false })
    expect(http).not.toHaveBeenCalled()
  })

  it('offers no menu where the chat isn’t one it can act on', async () => {
    await popup({ on: false })
    expect(more()).toBeNull()
  })
})

describe('Copy Session ID and Reference from the open chat’s header', () => {
  it('copies the id, and the profile’s reference, and says Copied', async () => {
    await popup()
    click(more())
    click(item('Copy Session ID'))
    await settle()
    expect(copies).toEqual([row.id])
    expect(item('Copied')).toBeDefined()
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    click(more())
    click(item('Copy Session Reference'))
    await settle()
    expect(copies).toEqual([row.id, `@session:writer/${row.id}`])
  })

  it('says when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } })
    await popup()
    click(more())
    click(item('Copy Session ID'))
    await settle()
    expect(item("Couldn't copy")).toBeDefined()
  })

  it('closes itself after saying so', async () => {
    vi.useFakeTimers()
    try {
      await popup()
      click(more())
      click(item('Copy Session ID'))
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(item('Copied')).toBeDefined()
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
      expect(labels()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps no report, nor its pending close, once the menu is closed', async () => {
    vi.useFakeTimers()
    try {
      await popup()
      click(more())
      click(item('Copy Session ID'))
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(item('Copied')).toBeDefined()
      // Closed by a click elsewhere before the report's own close: nothing of it is left to fire.
      click(document.body)
      expect(labels()).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps no report, nor its pending close, once the ⋯ button closes the menu', async () => {
    vi.useFakeTimers()
    try {
      await popup()
      click(more())
      click(item('Copy Session ID'))
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(item('Copied')).toBeDefined()
      click(more())
      expect(labels()).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the report when the 900 ms auto-close shuts the menu: an opening with the same id shows none', async () => {
    vi.useFakeTimers()
    try {
      const { useHeaderMenu, HeaderMenu } = await load<{ useHeaderMenu: () => any; HeaderMenu: unknown }>('components/HeaderMenu.tsx')
      let menu: ReturnType<typeof useHeaderMenu> | undefined
      const Harness = () => {
        menu = useHeaderMenu()
        return createElement(HeaderMenu as never, { menu, items: [{ key: 'copy', label: 'Copy', feedback: () => Promise.resolve(true) }] } as never)
      }
      root = createRoot(host)
      act(() => root!.render(createElement(Harness)))
      act(() => menu!.setOpen({ id: 7, x: 10, y: 10 }))
      click(item('Copy'))
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(item('Copied')).toBeDefined()
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
      expect(labels()).toEqual([])
      // Opened again under the very id the report was made for: a report left behind would show here.
      act(() => menu!.setOpen({ id: 7, x: 10, y: 10 }))
      expect(item('Copied')).toBeUndefined()
      expect(item('Copy')).toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not say Copied on, or close, a menu opened after a slow copy was asked', async () => {
    vi.useFakeTimers()
    try {
      slow = true
      await popup()
      click(more())
      click(item('Copy Session ID'))
      // The write is still pending: the menu is closed and opened again.
      click(document.body)
      click(more())
      expect(item('Copy Session ID')).toBeDefined()
      await act(async () => {
        release!()
        await Promise.resolve()
      })
      await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
      expect(copies).toEqual([row.id])
      expect(item('Copied')).toBeUndefined()
      expect(item('Copy Session ID')).toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Mark as unread from the open chat’s header', () => {
  it('keeps the dot while the chat is open', async () => {
    const { useOpenChatRead } = await load<{ useOpenChatRead: (...args: unknown[]) => (row: Row) => void }>('state/openChatRead.ts')
    const marksModule = await load<{ markRead: unknown; isUnread: (marks: unknown, row: Row) => boolean; showsUnread: (marks: unknown, row: Row, open: boolean) => boolean }>('state/chatMarks.ts')
    const { chatMenuItems } = await load<{ chatMenuItems: (row: Row, steps: Record<string, unknown>) => Item[] }>('state/chatMenu.ts')
    const { ChatHeader } = await load<{ ChatHeader: unknown }>('components/ChatHeader.tsx')
    const { useState, useCallback } = await import('react')
    let shown = false
    const Main = () => {
      const [marks, setMarks] = useState({ stars: [], seen: {}, baseline: 0, unread: [] as string[] })
      const updateMarks = useCallback((change: (current: typeof marks) => typeof marks) => setMarks(change), [])
      const toggle = useOpenChatRead(row.id, row, marks, updateMarks, () => Promise.resolve(true), true)
      shown = marksModule.showsUnread(marks, row, true)
      return createElement(ChatHeader as never, { title: row.title, menu: chatMenuItems(row, { read: { unread: marksModule.isUnread(marks, row), toggle: () => toggle(row) } }) } as never)
    }
    await mount(Main)
    click(more())
    click(item('Mark as unread'))
    await settle()
    expect(shown).toBe(true)
    click(more())
    expect(labels()).toEqual(['Mark as read'])
  })
})
