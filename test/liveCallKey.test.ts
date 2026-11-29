import { describe, expect, it } from 'vitest'
import { isLiveCallKey, type LiveCallKeyEvent } from '../src/renderer/src/state/liveCallKey'

const key = (over: Partial<LiveCallKeyEvent> = {}): LiveCallKeyEvent => ({
  key: 'l',
  ctrlKey: true,
  metaKey: false,
  shiftKey: true,
  altKey: false,
  repeat: false,
  isComposing: false,
  ...over
})

describe('the Live call shortcut key', () => {
  it('takes Ctrl or Command with Shift and L', () => {
    expect(isLiveCallKey(key(), false)).toBe(true)
    expect(isLiveCallKey(key({ ctrlKey: false, metaKey: true }), false)).toBe(true)
    expect(isLiveCallKey(key({ key: 'L' }), false)).toBe(true)
  })

  it('leaves every other key and state alone', () => {
    for (const other of [
      key({ shiftKey: false }),
      key({ altKey: true }),
      key({ ctrlKey: false, metaKey: false }),
      key({ key: 'k' }),
      key({ repeat: true }),
      key({ isComposing: true })
    ])
      expect(isLiveCallKey(other, false)).toBe(false)
  })

  it('stays quiet while Settings records a shortcut', () => {
    expect(isLiveCallKey(key(), true)).toBe(false)
  })
})
