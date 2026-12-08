// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook } from './hookHarness'
import {
  arrangeCombinedPinned,
  arrangePinned,
  combinedMixedKey,
  dropFromSavedOrder,
  EDGE_MAX_STEP,
  EDGE_ZONE,
  edgeScrollStep,
  hostOrder,
  loadCombinedOrder,
  loadOrders,
  mergedCombinedOrder,
  moved,
  ordered,
  pinIdOf,
  prefsPath,
  saveCombinedOrder,
  saveOrders,
  SYNC_KEY,
  usePinnedOrder,
  without,
  type PinnedOrders
} from '../src/renderer/src/state/pinnedOrder'
import type { ChatRow } from '../src/renderer/src/state/chats'

const row = (id: string, profile?: string, lineageRoot?: string): ChatRow => ({ id, title: id, pinned: true, profile, lineageRoot })
const none: PinnedOrders = { byProfile: {}, mixed: [] }
const ids = (rows: ChatRow[]) => rows.map(r => r.id)

describe('pinned chats order', () => {
  it('follows activity until ordered, then the order with chats pinned since on top', () => {
    const rows = [row('a'), row('b'), row('c')]
    expect(ids(arrangePinned(rows, none))).toEqual(['a', 'b', 'c'])
    expect(ids(arrangePinned(rows, { byProfile: { default: ['c', 'a'] }, mixed: [] }))).toEqual(['b', 'c', 'a'])
  })

  it('keys a compacted chat by its lineage root, so it keeps its place', () => {
    const tip = row('tip-2', undefined, 'root-1')
    expect(pinIdOf(tip)).toBe('root-1')
    expect(ids(arrangePinned([row('x'), tip], { byProfile: { default: ['root-1', 'x'] }, mixed: [] }))).toEqual(['tip-2', 'x'])
  })

  it('moves a row and saves every profile the section shows, with the mixed places', () => {
    const section = [row('a'), row('f1', 'Furina'), row('b')]
    const next = moved(section, 2, 0)
    expect(ids(next)).toEqual(['b', 'a', 'f1'])
    expect(moved(section, 1, 1)).toBe(section)
    const orders = ordered(none, next)
    expect(orders.byProfile).toEqual({ default: ['b', 'a'], furina: ['f1'] })
    expect(orders.mixed).toEqual(['default\u001fb', 'default\u001fa', 'furina\u001ff1'])
    expect(ordered(none, [row('a'), row('b')]).mixed).toEqual([])
  })

  it('fills each profile’s places in the mixed section in that profile’s own order', () => {
    const rows = [row('a'), row('f1', 'furina'), row('b'), row('f2', 'furina')]
    // A phone reordered Furina's pins; the mixed places stay where they were.
    const orders: PinnedOrders = {
      byProfile: { furina: ['f2', 'f1'] },
      mixed: ['default\u001fa', 'furina\u001ff1', 'default\u001fb', 'furina\u001ff2']
    }
    expect(ids(arrangePinned(rows, orders))).toEqual(['a', 'f2', 'b', 'f1'])
  })

  it('reads the host’s synced order, and asks a profile’s copy', () => {
    expect(hostOrder({ values: { 'chats.pinned_order': { value: ['a', 'b', 'a', 3, ''] } } })).toEqual(['a', 'b'])
    expect(hostOrder({ values: {} })).toBeNull()
    expect(hostOrder(null)).toBeNull()
    expect(prefsPath('default')).toBe('/api/plugins/conduit_push/conduit-prefs')
    expect(prefsPath('Furina')).toBe('/api/plugins/conduit_push/conduit-prefs?profile=Furina')
  })
})

describe('edge scrolling while dragging', () => {
  it('scrolls toward the nearer edge, faster the closer, and not in the middle', () => {
    expect(edgeScrollStep(300, 100, 500)).toBe(0)
    expect(edgeScrollStep(100 + EDGE_ZONE, 100, 500)).toBe(0)
    expect(edgeScrollStep(101, 100, 500)).toBeLessThan(0)
    expect(edgeScrollStep(499, 100, 500)).toBeGreaterThan(0)
    expect(Math.abs(edgeScrollStep(110, 100, 500))).toBeLessThan(Math.abs(edgeScrollStep(101, 100, 500)))
  })
  it('caps its speed past the edge and always moves inside the zone', () => {
    expect(edgeScrollStep(0, 100, 500)).toBe(-EDGE_MAX_STEP)
    expect(edgeScrollStep(900, 100, 500)).toBe(EDGE_MAX_STEP)
    expect(edgeScrollStep(100 + EDGE_ZONE - 1, 100, 500)).toBe(-1)
  })
  it('does nothing in a list too short to have a middle', () => {
    expect(edgeScrollStep(10, 0, 0)).toBe(0)
  })
})

describe("a chat unpinned or archived from the open chat's menu (desktop#503)", () => {
  const host = 'https://hermes.example.com'
  beforeEach(() => localStorage.clear())

  it('does not add an empty per-profile order for a chat that only sat in mixed (issue 520)', () => {
    const orders: PinnedOrders = { byProfile: { furina: ['f1'] }, mixed: ['default\u001fa'] }
    expect(without(orders, row('a'))).toEqual({ byProfile: { furina: ['f1'] }, mixed: [] })
  })

  it('leaves the saved order, and orders without it are left as they are', () => {
    const orders: PinnedOrders = { byProfile: { default: ['a', 'b'], furina: ['f1'] }, mixed: ['default\u001fa', 'furina\u001ff1', 'default\u001fb'] }
    expect(without(orders, row('a'))).toEqual({ byProfile: { default: ['b'], furina: ['f1'] }, mixed: ['furina\u001ff1', 'default\u001fb'] })
    expect(without(orders, row('zz'))).toBe(orders)
  })

  it('saves it here, sends the profile to the host, and the list reads it again', async () => {
    saveOrders(host, { byProfile: { furina: ['f1', 'f2'] }, mixed: [] })
    const http = vi.fn(async (_method: 'GET' | 'PUT', _path: string, _body?: unknown) => ({}))
    const list = renderHook(() => usePinnedOrder(host, [], http), undefined)
    expect(list.result().orders.byProfile.furina).toEqual(['f1', 'f2'])
    act(() => dropFromSavedOrder(host, row('f1', 'Furina'), http))
    expect(loadOrders(host).byProfile.furina).toEqual(['f2'])
    expect(list.result().orders.byProfile.furina).toEqual(['f2'])
    expect(http).toHaveBeenCalledWith('PUT', prefsPath('Furina'), expect.objectContaining({ changes: { [SYNC_KEY]: ['f2'] } }))
    // A chat with no place in the order changes nothing and sends nothing.
    http.mockClear()
    act(() => dropFromSavedOrder(host, row('other', 'Furina'), http))
    expect(http).not.toHaveBeenCalled()
    // Another dashboard's list doesn't read this one's change.
    const elsewhere = renderHook(() => usePinnedOrder('https://other.example.com', [], http), undefined)
    act(() => dropFromSavedOrder(host, row('f2', 'Furina'), http))
    expect(elsewhere.result().orders.byProfile.furina).toBeUndefined()
    expect(http).toHaveBeenCalledWith('PUT', prefsPath('Furina'), expect.objectContaining({ changes: { [SYNC_KEY]: null } }))
    list.unmount()
    elsewhere.unmount()
  })

  it("reads the orders again when another window saves them (a pop-out's filing), so a re-pin goes on top", () => {
    saveOrders(host, { byProfile: { furina: ['f1', 'f2'] }, mixed: [] })
    const list = renderHook(() => usePinnedOrder(host, [], vi.fn(async () => ({}))), undefined)
    // The other window's write reaches this one as a storage event only.
    localStorage.setItem(`conduit.pinnedChatOrder.${host}`, JSON.stringify({ byProfile: { furina: ['f2'] }, mixed: [] }))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }))
    })
    expect(list.result().orders.byProfile.furina).toEqual(['f1', 'f2'])
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: `conduit.pinnedChatOrder.${host}` }))
    })
    expect(list.result().orders.byProfile.furina).toEqual(['f2'])
    list.unmount()
  })
})

describe('combined dashboards pinned chats order (issue 1427)', () => {
  const hostA = 'https://a.example'
  const hostB = 'https://b.example'
  const otherRow = (host: string, id: string, profile?: string, lineageRoot?: string) => ({ ...row(id, profile, lineageRoot), host })
  beforeEach(() => localStorage.clear())

  it('arranges pinned rows across hosts using each host’s synced order and the shared combined order', () => {
    const a1 = row('a1')
    const a2 = row('a2')
    const b1 = otherRow(hostB, 'b1', 'mira')
    const b2 = otherRow(hostB, 'b2', 'mira')
    const ordersByHost: Record<string, PinnedOrders> = {
      [hostA]: { byProfile: { default: ['a2', 'a1'] }, mixed: [] },
      [hostB]: { byProfile: { mira: ['b2', 'b1'] }, mixed: [] }
    }
    const combined = [
      combinedMixedKey(b1, hostA),
      combinedMixedKey(a1, hostA),
      combinedMixedKey(b2, hostA),
      combinedMixedKey(a2, hostA)
    ]
    // Each (host, profile) slot fills in that host's own synced order, while slots keep the combined order.
    expect(ids(arrangeCombinedPinned([a1, b1, a2, b2], hostA, ordersByHost, combined))).toEqual(['b2', 'a2', 'b1', 'a1'])
    // Switching active host to B keeps the exact same combined order.
    const fromB = [otherRow(hostA, 'a1'), row('b1', 'mira'), otherRow(hostA, 'a2'), row('b2', 'mira')]
    expect(ids(arrangeCombinedPinned(fromB, hostB, ordersByHost, combined))).toEqual(['b2', 'a2', 'b1', 'a1'])
  })

  it('syncs reordered and unpinned other-host chats back to their owning host', async () => {
    const a1 = row('a1')
    const b1 = otherRow(hostB, 'b1', 'Mira')
    const b2 = otherRow(hostB, 'b2', 'Mira')
    const localHttp = vi.fn(async (_method: 'GET' | 'PUT', _path: string, _body?: unknown) => ({ values: {} }))
    const otherHttp = vi.fn(async (_host: string, method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method === 'GET' ? { values: { [SYNC_KEY]: { value: ['b2', 'b1'] } } } : {}
    )
    const hook = renderHook(() => usePinnedOrder(hostA, [a1], localHttp, [b1, b2], otherHttp, true), undefined)
    await act(async () => {
      await Promise.resolve()
    })
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'GET', prefsPath('Mira'))
    expect(ids(hook.result().arrange([a1, b1, b2]))).toEqual(['a1', 'b2', 'b1'])

    localHttp.mockClear()
    otherHttp.mockClear()
    // Reorder across hosts: [b1, a1, b2] changes B's mira order and saves the combined order.
    act(() => hook.result().reorder([b1, a1, b2], true))
    expect(ids(hook.result().arrange([a1, b1, b2]))).toEqual(['b1', 'a1', 'b2'])
    expect(loadCombinedOrder()).toEqual([
      combinedMixedKey(b1, hostA),
      combinedMixedKey(a1, hostA),
      combinedMixedKey(b2, hostA)
    ])
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'PUT', prefsPath('Mira'), expect.objectContaining({ changes: { [SYNC_KEY]: ['b1', 'b2'] } }))
    expect(loadOrders(hostB).byProfile.mira).toEqual(['b1', 'b2'])

    // Unpinning b1 drops it from host B's synced order and from the combined order.
    otherHttp.mockClear()
    act(() => hook.result().drop(b1))
    expect(otherHttp).toHaveBeenCalledWith(hostB, 'PUT', prefsPath('Mira'), expect.objectContaining({ changes: { [SYNC_KEY]: ['b2'] } }))
    expect(loadCombinedOrder()).toEqual([combinedMixedKey(a1, hostA), combinedMixedKey(b2, hostA)])

    // Dropping the combined group below two forgets the local combined interleaving.
    saveCombinedOrder([combinedMixedKey(a1, hostA), combinedMixedKey(b2, hostA)])
    hook.unmount()
    const solo = renderHook(() => usePinnedOrder(hostA, [a1], localHttp, [], otherHttp, false), undefined)
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadCombinedOrder()).toEqual([])
    solo.unmount()
  })
  it('keeps an absent host’s places when the unified section is reordered without it (desktop#1438)', async () => {
    const a1 = row('a1')
    const a2 = row('a2')
    const b1Key = `${hostB}\u001fmira\u001fb1`
    const b2Key = `${hostB}\u001fmira\u001fb2`
    // Host B is offline: its chats aren't in the section, but its saved places are.
    saveCombinedOrder([b1Key, combinedMixedKey(a1, hostA), b2Key, combinedMixedKey(a2, hostA)])
    const localHttp = vi.fn(async (_method: 'GET' | 'PUT', _path: string, _body?: unknown) => ({ values: {} }))
    const otherHttp = vi.fn(async () => ({ values: {} }))
    const hook = renderHook(() => usePinnedOrder(hostA, [a1, a2], localHttp, [], otherHttp, true), undefined)
    await act(async () => {
      await Promise.resolve()
    })
    act(() => hook.result().reorder([a2, a1], true))
    expect(loadCombinedOrder()).toEqual([b1Key, combinedMixedKey(a2, hostA), combinedMixedKey(a1, hostA), b2Key])
    hook.unmount()
  })

  it('merges a reordered section into the saved order, keeping each absent key after the key it followed', () => {
    const k = (host: string, id: string) => `${host}\u001fdefault\u001f${id}`
    expect(mergedCombinedOrder([], [k('A', '1'), k('A', '2')])).toEqual([k('A', '1'), k('A', '2')])
    expect(mergedCombinedOrder([k('B', 'x'), k('A', '1'), k('A', 'gone'), k('B', 'y'), k('A', '2')], [k('A', '2'), k('A', 'new'), k('A', '1')])).toEqual([
      k('B', 'x'),
      k('A', '2'),
      k('A', 'new'),
      k('A', '1'),
      k('B', 'y')
    ])
    // A profile left out of All on a shown host keeps its places the same way.
    const kp = (profile: string, id: string) => `A\u001f${profile}\u001f${id}`
    expect(mergedCombinedOrder([kp('mira', 'x'), kp('default', '1'), kp('mira', 'y'), kp('default', '2')], [kp('default', '2'), kp('default', '1')])).toEqual([
      kp('mira', 'x'),
      kp('default', '2'),
      kp('default', '1'),
      kp('mira', 'y')
    ])
  })
})
