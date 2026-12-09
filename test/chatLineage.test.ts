import { describe, expect, it, vi } from 'vitest'
import { chatListPath, type ChatRow } from '../src/renderer/src/state/chats'
import { lineageRootOf, popOutRequest, readLineageRoot } from '../src/renderer/src/state/chatLineage'

const row = (id: string, lineageRoot?: string, profile?: string): ChatRow => ({ id, title: id, pinned: false, lineageRoot, profile })

describe("a chat's lineage root, for the window its pop-out opens", () => {
  it('is the row’s root where it differs from the chat’s own id, in the chat’s own profile', () => {
    const rows = [row('new', 'old'), row('plain'), row('other', 'root', 'work')]
    expect(lineageRootOf(rows, 'new')).toBe('old')
    expect(lineageRootOf(rows, 'plain')).toBeUndefined()
    expect(lineageRootOf(rows, 'absent')).toBeUndefined()
    // A row of another profile is another chat.
    expect(lineageRootOf(rows, 'other')).toBeUndefined()
    expect(lineageRootOf([row('other', 'root', 'Work')], 'other', 'work')).toBe('root')
    // A root equal to the id files nothing extra, and no rows answer nothing.
    expect(lineageRootOf([row('same', 'same')], 'same')).toBeUndefined()
    expect(lineageRootOf(null, 'new')).toBeUndefined()
  })

  it('is read from the chat list’s first page; a failed read leaves the window as before', async () => {
    const http = vi.fn(async () => ({
      sessions: [{ id: 'new', title: 'Chat', pinned: false, _lineage_root_id: 'old', message_count: 4 }]
    }))
    expect(await readLineageRoot(http, 'new')).toBe('old')
    expect(http).toHaveBeenCalledWith('GET', chatListPath(0), undefined, 4_000)

    const failed = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(await readLineageRoot(failed, 'new')).toBeUndefined()
  })

  it('goes with the window’s request where the chat has one, and is left out where it has none', async () => {
    const http = vi.fn(async () => ({ sessions: [{ id: 'new', title: 'Chat', pinned: false, _lineage_root_id: 'old', message_count: 4 }] }))
    const chat = { id: 'new', profile: 'default', title: 'Chat', author: 'Hermes' }
    expect(await popOutRequest(http, chat)).toEqual({ ...chat, lineageRoot: 'old' })

    const failed = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(await popOutRequest(failed, chat)).toEqual(chat)
  })

  it('is not read again for a request that brings it, as a docked chat opened from a list row does (issue 1483)', async () => {
    const http = vi.fn(async () => ({ sessions: [{ id: 'new', title: 'Chat', pinned: false, _lineage_root_id: 'other', message_count: 4 }] }))
    const chat = { id: 'new', profile: 'default', title: 'Chat', host: 'https://far.example', lineageRoot: 'old' }
    expect(await popOutRequest(http, chat)).toEqual(chat)
    expect(http).not.toHaveBeenCalled()
    // One opened from Artifacts or a Tasks run came without it: its host's list says.
    const { lineageRoot: _root, ...bare } = chat
    expect(await popOutRequest(http, bare)).toEqual({ ...bare, lineageRoot: 'other' })
  })
})
