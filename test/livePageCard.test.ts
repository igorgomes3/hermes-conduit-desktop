// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { FunctionComponent } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

afterEach(() => {
  document.body.innerHTML = ''
})

// Imported by path, as the other component tests do: the tests' typecheck draws no JSX.
type Directive = { id: string; version: number | null }
async function livePageCard(): Promise<FunctionComponent<{ page: Directive }>> {
  const path = '../src/renderer/src/components/LivePages.tsx'
  return ((await import(/* @vite-ignore */ path)) as { LivePageCard: FunctionComponent<{ page: Directive }> }).LivePageCard
}

const HTML = '/api/plugins/conduit_push/pages/'

/**
 * The card's host: a page's HTML read by its route, its title from the page's own route, an address from
 * `pageUrl`, and whether that address is still served from `pageServed`.
 */
function hostWith({ html, served = () => Promise.resolve(true), url = (id: string) => `about:blank#${id}` }: {
  html: (id: string) => string
  served?: (address: string) => Promise<boolean>
  url?: (id: string) => string
}) {
  const reads: string[] = []
  const servedAsked: string[] = []
  const conduit = {
    httpOutcome: async (_method: string, path: string) => {
      const id = path.startsWith(HTML) ? path.slice(HTML.length).split('/')[0]! : ''
      if (path.endsWith('/html')) reads.push(id)
      try {
        if (path.endsWith('/html')) return { ok: true, result: html(id) }
        if (path === `${HTML}${id}`) return { ok: true, result: { ok: true, page: { id, title: `Page ${id}`, current: 1, versions: [{ n: 1 }] } } }
        return { ok: true, result: { ok: true } }
      } catch (error) {
        return { ok: false, error: (error as Error).message }
      }
    },
    pageUrl: async (written: string) => url(written.replace(/<[^>]*>/g, '')),
    pageServed: (address: string) => {
      servedAsked.push(address)
      return served(address)
    }
  }
  ;(window as unknown as { conduit: unknown }).conduit = conduit
  const host = document.createElement('div')
  document.body.append(host)
  return { host, root: createRoot(host), reads, servedAsked }
}

const renderer = (Card: FunctionComponent<{ page: Directive }>, page: Directive) =>
  createElement(Card, { page })

describe('a Live Page card in a reply (leftovers of #1489)', () => {
  it('says what failed when the first read does, and Try Again reads again', async () => {
    let fails = true
    const m = hostWith({
      html: () => {
        if (fails) throw new Error('The host did not answer.')
        return '<p>one</p>'
      }
    })
    const Card = await livePageCard()
    await act(async () => m.root.render(renderer(Card, { id: 'habits', version: null })))
    await settle()
    expect(m.host.textContent).toContain('The host did not answer.')
    expect(m.host.querySelector('iframe')).toBeNull()
    const again = [...m.host.querySelectorAll('button')].find(button => button.textContent === 'Try Again')
    expect(again).not.toBeUndefined()
    fails = false
    act(() => again!.click())
    await settle()
    expect(m.reads).toEqual(['habits', 'habits'])
    expect(m.host.innerHTML).toContain('#one')
    act(() => m.root.unmount())
  })

  it('keeps the frame a read again failed to replace, while the main process still serves its address', async () => {
    let fails = false
    const m = hostWith({
      html: () => {
        if (fails) throw new Error('The host did not answer.')
        return '<p>one</p>'
      }
    })
    const Card = await livePageCard()
    await act(async () => m.root.render(renderer(Card, { id: 'habits', version: null })))
    await settle()
    expect(m.host.innerHTML).toContain('#one')
    const open = [...m.host.querySelectorAll('button')].find(button => button.textContent === 'Open full screen')!
    act(() => open.click())
    await settle()
    // Back from full screen the card reads again, and that read fails.
    fails = true
    const done = [...document.querySelectorAll('.page-full button')].find(button => button.textContent === 'Done') as HTMLButtonElement
    act(() => done.click())
    await settle()
    expect(m.servedAsked).toContain('about:blank#one')
    expect(m.host.innerHTML).toContain('#one')
    expect(m.host.textContent).not.toContain('The host did not answer.')
    act(() => m.root.unmount())
  })

  it('says what failed instead of drawing an address the main process has forgotten, and Try Again reads again', async () => {
    let fails = false
    let serves = false
    const m = hostWith({
      html: () => {
        if (fails) throw new Error('The host did not answer.')
        return '<p>one</p>'
      },
      served: () => Promise.resolve(serves)
    })
    const Card = await livePageCard()
    await act(async () => m.root.render(renderer(Card, { id: 'habits', version: null })))
    await settle()
    const open = [...m.host.querySelectorAll('button')].find(button => button.textContent === 'Open full screen')!
    act(() => open.click())
    await settle()
    // The newest 40 addresses are all the main process keeps: this one is gone by now.
    fails = true
    const done = [...document.querySelectorAll('.page-full button')].find(button => button.textContent === 'Done') as HTMLButtonElement
    act(() => done.click())
    await settle()
    expect(m.servedAsked).toContain('about:blank#one')
    expect(m.host.querySelector('iframe')).toBeNull()
    expect(m.host.textContent).toContain('The host did not answer.')
    fails = false
    serves = true
    const again = [...m.host.querySelectorAll('button')].find(button => button.textContent === 'Try Again')
    expect(again).not.toBeUndefined()
    act(() => again!.click())
    await settle()
    expect(m.host.innerHTML).toContain('#one')
    act(() => m.root.unmount())
  })

  it('drops the kept address when another page arrives', async () => {
    const m = hostWith({ html: id => (id === 'habits' ? '<p>one</p>' : '') })
    const Card = await livePageCard()
    await act(async () => m.root.render(renderer(Card, { id: 'habits', version: null })))
    await settle()
    expect(m.host.innerHTML).toContain('#one')
    // The same card draws another page now, and that one can't be read: the first page's frame is not its own.
    await act(async () => m.root.render(renderer(Card, { id: 'budget', version: null })))
    await settle()
    expect(m.host.innerHTML).not.toContain('#one')
    expect(m.host.textContent).toContain('Update the Conduit plugin')
    act(() => m.root.unmount())
  })
})
