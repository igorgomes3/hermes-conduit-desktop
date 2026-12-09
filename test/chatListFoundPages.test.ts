// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pageRows, titledRows, type PageSummary } from '../src/renderer/src/state/livePages'

const reads: string[] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: async () => ({ ok: true }) },
  GatewayError: class extends Error {},
  dashboardHttp: () => async (_method: string, path: string) => {
    reads.push(path)
    return {
      ok: true,
      pages: [
        { id: 'cafe-aaa', title: 'Café budget', updated_at: 200, current: 1, version_count: 1 },
        { id: 'habits-bbb', title: 'Habit tracker', description: 'Budget for the gym', updated_at: 100, current: 1, version_count: 1 }
      ]
    }
  }
}))

beforeEach(() => {
  reads.length = 0
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

const type = (input: HTMLInputElement, text: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const settle = () => act(async () => void (await new Promise(resolve => setTimeout(resolve, 0))))

const summary = (id: string, title: string, description = ''): PageSummary => ({ id, title, description, updatedAt: 1, current: 1, versionCount: 1 })

describe('Live Pages in the Chats search', () => {
  it('matches a title alone, accents and case folded', () => {
    const rows = pageRows([{ store: { host: null, profile: 'default' }, pages: [summary('cafe-aaa', 'Café budget'), summary('habits-bbb', 'Habit tracker', 'Budget for the gym')] }])
    expect(titledRows(rows, 'cafe').map(row => row.page.id)).toEqual(['cafe-aaa'])
    // The description is the Live Pages list's own search, not Chats'.
    expect(titledRows(rows, 'BUDGET').map(row => row.page.id)).toEqual(['cafe-aaa'])
    expect(titledRows(rows, '  ')).toEqual([])
  })

  it('lists the pages a search finds under the chats, read once the search starts', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(ChatList as never, {
          rows: [{ id: 'a', title: 'Alpha', activeAt: Date.now(), pinned: false }],
          error: null,
          selectedId: null,
          runningIds: new Set(),
          onSelect: () => {},
          onNewChat: () => {},
          pageSearch: { connected: true, stores: [{ host: null, profile: 'default' }], served: true, farHosts: [] }
        } as never)
      )
    )
    await settle()
    // Nothing is read, and no section shows, until there is a query.
    expect(reads).toEqual([])
    expect(host.querySelector('[aria-label="Live Pages"]')).toBeNull()

    const input = host.querySelector('.chatlist-search input') as HTMLInputElement
    type(input, 'cafe')
    await settle()
    const group = host.querySelector('[aria-label="Live Pages"]')
    expect(group?.textContent).toContain('Café budget')
    expect(group?.textContent).not.toContain('Habit tracker')
    // No chat matches, yet the list doesn't say nothing does.
    expect(host.textContent).not.toContain('No matching conversations')

    // Another key reads nothing again.
    type(input, 'cafe b')
    await settle()
    expect(reads).toHaveLength(1)

    type(input, '')
    await settle()
    expect(host.querySelector('[aria-label="Live Pages"]')).toBeNull()
    act(() => root.unmount())
  })
})
