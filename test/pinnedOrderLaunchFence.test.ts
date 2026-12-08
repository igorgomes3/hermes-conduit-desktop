// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import { loadOrders, prefsPath, saveOrders, SYNC_KEY, usePinnedOrder } from '../src/renderer/src/state/pinnedOrder'
import type { ChatRow } from '../src/renderer/src/state/chats'

const pin = (id: string, profile = 'coder'): ChatRow => ({ id, title: id, pinned: true, profile })
const answer = (ids: string[]) => ({ values: { [SYNC_KEY]: { value: ids } } })

/** A GET whose answer is held until the test lets it land. */
function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

describe('a pinned-order drag while the launch read is in flight (issue 1444)', () => {
  const host = 'https://hermes.example.com'
  beforeEach(() => localStorage.clear())

  it('keeps the drag when the older answer lands, in the list and on disk', async () => {
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    const read = held<unknown>()
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    expect(http).toHaveBeenCalledWith('GET', prefsPath('coder'))

    // The person drags c to the top before the launch read answers.
    act(() => list.result().reorder([c, a, b]))
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'a', 'b'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'a', 'b'])
    expect(http).toHaveBeenCalledWith('PUT', prefsPath('coder'), expect.objectContaining({ changes: { [SYNC_KEY]: ['c', 'a', 'b'] } }))

    // The answer describes the order the host held before the drag.
    read.resolve(answer(['a', 'b', 'c']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'a', 'b'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'a', 'b'])
    list.unmount()
  })

  it('still takes the launch answer when nothing was written locally', async () => {
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    const read = held<unknown>()
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    read.resolve(answer(['c', 'b', 'a']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'b', 'a'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'b', 'a'])
    list.unmount()
  })

  it('takes the launch answer when the order saved here is unchanged', async () => {
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    // This computer already holds an order for the profile, and nobody touches it.
    saveOrders(host, { byProfile: { coder: ['a', 'b', 'c'] }, mixed: [] })
    const read = held<unknown>()
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    read.resolve(answer(['c', 'b', 'a']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'b', 'a'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'b', 'a'])
    list.unmount()
  })

  it('keeps an unpin made while the read is in flight even though the saved order did not hold the chat', async () => {
    const a = pin('a')
    const z = pin('z')
    const read = held<unknown>()
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(() => usePinnedOrder(host, [z, a], http), undefined)
    // No order saved here yet, so unpinning z writes nothing.
    expect(loadOrders(host).byProfile.coder).toBeUndefined()
    act(() => list.result().drop(z))
    expect(http).not.toHaveBeenCalledWith('PUT', prefsPath('coder'), expect.anything())
    expect(loadOrders(host).byProfile.coder).toBeUndefined()

    // The host's older answer still lists z; taken, it would hold a place for a chat
    // that is no longer pinned, so re-pinning it would not put it on top (desktop#503).
    read.resolve(answer(['z', 'a']))
    await settle()
    expect(list.result().orders.byProfile.coder).toBeUndefined()
    expect(loadOrders(host).byProfile.coder).toBeUndefined()
    list.unmount()
  })

  it('drops the answer when another window unpinned while the read was in flight', async () => {
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    // This computer already holds the host's order, so nothing here changes.
    saveOrders(host, { byProfile: { coder: ['a', 'b', 'c'] }, mixed: [] })
    const read = held<unknown>()
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    // A pop-out unpinned a chat the order does not hold: it writes no order, only its drop count.
    // Above this window's own count, since only the change since the read went out matters.
    localStorage.setItem('conduit.pinnedDropEpoch.' + host + '|coder', '9')
    read.resolve(answer(['c', 'b', 'a']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['a', 'b', 'c'])
    expect(loadOrders(host).byProfile.coder).toEqual(['a', 'b', 'c'])
    list.unmount()
  })

  it('keeps a kept host’s unpin made while that host’s read is in flight', async () => {
    const hostA = 'https://a.example'
    const hostB = 'https://b.example'
    const a1 = pin('a1', 'default')
    const b1 = { ...pin('b1', 'mira'), host: hostB }
    const b2 = { ...pin('b2', 'mira'), host: hostB }
    const read = held<unknown>()
    const localHttp = vi.fn(async () => ({ values: {} }))
    const otherHttp = vi.fn((_h: string, method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(
      () => usePinnedOrder(hostA, [a1], localHttp as never, [b1, b2], otherHttp as never, true),
      undefined
    )
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'GET', prefsPath('mira'))
    // No order saved for B here yet, so unpinning b1 writes nothing.
    expect(loadOrders(hostB).byProfile.mira).toBeUndefined()
    act(() => list.result().drop(b1))
    expect(otherHttp).not.toHaveBeenCalledWith(hostB, 'PUT', prefsPath('mira'), expect.anything())

    read.resolve(answer(['b1', 'b2']))
    await settle()
    expect(loadOrders(hostB).byProfile.mira).toBeUndefined()
    list.unmount()
  })

  it('drops a kept host’s pre-drag answer after that host’s pins were rearranged here', async () => {
    const hostA = 'https://a.example'
    const hostB = 'https://b.example'
    const a1 = pin('a1', 'default')
    const b1 = { ...pin('b1', 'mira'), host: hostB }
    const b2 = { ...pin('b2', 'mira'), host: hostB }
    const read = held<unknown>()
    const localHttp = vi.fn(async () => ({ values: {} }))
    const otherHttp = vi.fn((_h: string, method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? read.promise : Promise.resolve({})
    )
    const list = renderHook(
      () => usePinnedOrder(hostA, [a1], localHttp as never, [b1, b2], otherHttp as never, true),
      undefined
    )
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'GET', prefsPath('mira'))

    // B's two pins are moved here while B's read is in flight.
    act(() => list.result().reorder([b2, b1]))
    expect(loadOrders(hostB).byProfile.mira).toEqual(['b2', 'b1'])
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'PUT', prefsPath('mira'), expect.objectContaining({ changes: { [SYNC_KEY]: ['b2', 'b1'] } }))

    read.resolve(answer(['b1', 'b2']))
    await settle()
    expect(loadOrders(hostB).byProfile.mira).toEqual(['b2', 'b1'])
    list.unmount()
  })
})
