// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import type { PendingRequest } from '../src/shared/ipc'
import { expiredFor, resetExpiredQuestions, takeCancel } from '../src/renderer/src/state/expiredQuestions'
import { useRequests } from '../src/renderer/src/state/useNeedsYou'

const ask = (id: string): PendingRequest => ({ id, method: 'clarify', sessionId: 'live-1', params: { questions: [] }, receivedAt: 0 })

describe("the window's requests", () => {
  let list: PendingRequest[]
  let reads: number
  let push: ((list: PendingRequest[]) => void) | null
  /** The last listener, kept after unmount: a push can still be on its way when the window goes. */
  let listener: ((list: PendingRequest[]) => void) | null
  /** The same for the event listener: a `request.cancel` can be on its way too. */
  let events: ((event: { type: string; payload: unknown }) => void) | null
  /** When false, a read waits until the test resolves it: the order of reads and pushes can be controlled. */
  let auto: boolean
  let pendingReads: ((list: PendingRequest[]) => void)[]

  beforeEach(() => {
    resetExpiredQuestions()
    list = []
    reads = 0
    push = null
    listener = null
    events = null
    auto = true
    pendingReads = []
    ;(window as unknown as { conduit: unknown }).conduit = {
      requests: () => {
        reads++
        return auto ? Promise.resolve(list) : new Promise<PendingRequest[]>(resolve => pendingReads.push(resolve))
      },
      onRequests: (fn: (list: PendingRequest[]) => void) => {
        push = fn
        listener = fn
        return () => {
          if (push === fn) push = null
        }
      },
      onEvent: (fn: (event: { type: string; payload: unknown }) => void) => {
        events = fn
        return () => undefined
      }
    }
  })

  afterEach(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  })

  it('reads the main process again when the window is shown or focused, so a missed change is not kept', async () => {
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    expect(reads).toBe(1)
    expect(hook.result()).toEqual([])
    // The list changed while this window was suspended: its IPC update never landed.
    list = [ask('missed')]
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['missed'])
    expect(reads).toBe(2)
    // And it is cleared the same way.
    list = []
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(hook.result()).toEqual([])
    expect(reads).toBe(3)
    hook.unmount()
  })

  it('does not read while the window is hidden', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    expect(reads).toBe(1)
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(reads).toBe(1)
    hook.unmount()
  })

  it('keeps the list already drawn when a read brings the same requests', async () => {
    list = [ask('same')]
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    const drawn = hook.result()
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(hook.result()).toBe(drawn)
    hook.unmount()
  })

  it('drops a read that started before a push, so an older answer cannot overwrite the newer list', async () => {
    auto = false
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    expect(pendingReads).toHaveLength(1)
    await act(async () => push!([ask('live')]))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['live'])
    // The mount's read finally answers with the list from before the push.
    await act(async () => pendingReads.shift()!([]))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['live'])
    hook.unmount()
  })

  it('lets only the newest read publish when an older one answers after it', async () => {
    auto = false
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(pendingReads).toHaveLength(2)
    await act(async () => pendingReads[1]!([ask('newer')]))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['newer'])
    await act(async () => pendingReads[0]!([ask('older')]))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['newer'])
    hook.unmount()
  })

  it('drops a push that was already on its way when the window unmounted', async () => {
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    const late = listener!
    hook.unmount()
    // The main process dispatched this before hearing the window was gone.
    await act(async () => late([ask('late')]))
    await settle()
    // The push did not reach the kept-question store the gone window used to feed.
    takeCancel({ id: 'late', reason: 'timeout' })
    expect(expiredFor('live-1')).toEqual([])
  })

  it('drops a request.cancel that was already on its way when the window unmounted', async () => {
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    // The window knew this question while it was up, so a cancel would have kept its card.
    await act(async () => push!([ask('waiting')]))
    await settle()
    const late = events!
    hook.unmount()
    await act(async () => late({ type: 'request.cancel', payload: { id: 'waiting', reason: 'timeout' } }))
    expect(expiredFor('live-1')).toEqual([])
  })
})
