// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** The kit's `host.state` module is a .tsx the node tsconfig cannot type (TS6142), so it is loaded through a variable. */
interface Host {
  onEvent(type: string, listener: (event: { type: string }) => void): () => void
}
let host: Host

const unsubscribe = vi.fn()
const onEvent = vi.fn(() => unsubscribe)

beforeAll(async () => {
  const path = '../src/renderer/src/plugins/sdk'
  const sdk = (await import(/* @vite-ignore */ path)) as { host: Host }
  host = sdk.host
})

beforeEach(() => {
  unsubscribe.mockReset()
  onEvent.mockClear()
  ;(window as unknown as { conduit: unknown }).conduit = { onEvent }
})

describe('the kit’s gateway listeners', () => {
  it('keeps its one window subscription while listeners remain, and lets it go with the last one', () => {
    const first = host.onEvent('message.complete', () => {})
    const second = host.onEvent('session.usage', () => {})
    expect(onEvent).toHaveBeenCalledTimes(1)

    first()
    expect(unsubscribe).not.toHaveBeenCalled()

    second()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('opens a fresh subscription for a listener that comes after all have gone', () => {
    const before = host.onEvent('message.complete', () => {})
    before()
    expect(unsubscribe).toHaveBeenCalledTimes(1)

    const after = host.onEvent('message.complete', () => {})
    expect(onEvent).toHaveBeenCalledTimes(2)
    after()
    expect(unsubscribe).toHaveBeenCalledTimes(2)
  })
})
