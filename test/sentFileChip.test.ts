// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

const calls: unknown[][] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (...args: unknown[]) => {
      calls.push(['http', ...args])
      return { dataUrl: 'data:text/plain;base64,c3RvcmVk' }
    },
    rpc: async (...args: unknown[]) => {
      calls.push(['rpc', ...args])
      return { data_base64: 'aGVybWVz' }
    }
  }
}))

beforeEach(() => {
  calls.length = 0
  document.body.replaceChildren()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

const PASTE = 'pasted_content_2026-12-09_03-00-00-000_00ab12.txt'

async function chip(attachment: unknown) {
  const path = '../src/renderer/src/components/Transcript'
  const { FileChip } = (await import(/* @vite-ignore */ path)) as { FileChip: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(FileChip as never, { attachment } as never)))
  await settle()
  return { host, root }
}

describe('a sent message’s file chip opens what was sent', () => {
  it('opens a paste this window just sent from the bytes still here, with no read from the host', async () => {
    const { host, root } = await chip({ kind: 'file', value: PASTE, staged: { name: PASTE, mime: 'text/plain', base64: btoa('what I pasted') } })
    const button = host.querySelector<HTMLButtonElement>('button.chip')!
    expect(button.textContent).toBe('Pasted text')
    act(() => button.click())
    await settle()
    const viewer = document.body.querySelector('.file-viewer')!
    expect(viewer.querySelector('.file-viewer-paste')?.textContent).toBe('what I pasted')
    // The person's own bytes: nothing to download.
    expect([...viewer.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Done'])
    expect(calls).toEqual([])
    act(() => root.unmount())
  })

  it('reads one stored on the host by its path, and leaves a bare name unopenable', async () => {
    const stored = await chip({ kind: 'file', value: `/home/me/.hermes/uploads/${PASTE}` })
    act(() => stored.host.querySelector<HTMLButtonElement>('button.chip')!.click())
    await settle()
    expect(calls).toHaveLength(1)
    expect(String(calls[0][2])).toContain(encodeURIComponent(`/home/me/.hermes/uploads/${PASTE}`))
    expect([...document.body.querySelectorAll('.file-viewer button')].map(b => b.textContent)).toEqual(['Download', 'Done'])
    act(() => stored.root.unmount())
    const bare = await chip({ kind: 'file', value: 'notes.txt' })
    expect(bare.host.querySelector('button')).toBeNull()
    expect(bare.host.querySelector('span.chip')?.textContent).toBe('notes.txt')
    act(() => bare.root.unmount())
  })
})

describe('a room message’s file is read from where it is kept', () => {
  it('reads a stored file through the plugin only when it reads any type, else Hermes’ attachment, else nothing', async () => {
    const { roomFileReader } = await import('../src/renderer/src/state/roomPictures')
    const path = '/h/conduit/room-files/20261209-ab/notes.txt'
    const stored = roomFileReader({ name: 'notes.txt', path }, 'r1', 'e1', true)!
    expect(await stored()).toEqual({ name: 'notes.txt', mime: 'text/plain', base64: 'c3RvcmVk' })
    expect(calls[0].slice(0, 3)).toEqual(['http', 'GET', `/api/plugins/conduit_push/room-files/data-url?path=${encodeURIComponent(path)}`])
    // A plugin that reads only pictures back (no `room-file-reads`) isn't asked for a file.
    expect(roomFileReader({ name: 'notes.txt', path }, 'r1', 'e1', false)).toBeNull()
    // A path the route doesn't store isn't asked for either.
    expect(roomFileReader({ name: 'notes.txt', path: '/etc/passwd' }, 'r1', 'e1', true)).toBeNull()
    calls.length = 0
    const kept = roomFileReader({ name: 'a.txt', attachmentId: 'att1' }, 'r1', 'e1', false)!
    expect(await kept()).toEqual({ name: 'a.txt', mime: 'application/octet-stream', base64: 'aGVybWVz' })
    expect(calls).toEqual([['rpc', 'groups.attachment.download', { room_id: 'r1', event_id: 'e1', attachment_id: 'att1' }]])
    expect(roomFileReader({ name: 'a.txt', attachmentId: 'att1' }, 'r1', undefined, true)).toBeNull()
  })
})
