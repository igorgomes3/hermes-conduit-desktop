import { describe, expect, it } from 'vitest'
import { liveCallTarget } from '../src/renderer/src/state/liveCallTarget'

describe('the Live call shortcut', () => {
  it('calls in the chat on screen', () => {
    expect(liveCallTarget({ onChats: true, connected: true, running: false, docked: false })).toBe('chat')
  })

  it("calls in another dashboard's chat docked over the chat pane", () => {
    expect(liveCallTarget({ onChats: true, connected: true, running: false, docked: true })).toBe('docked')
  })

  it('keeps the small window for every other case, bringing a running call forward', () => {
    const elsewhere = [
      { onChats: false, connected: true, running: false, docked: false },
      { onChats: true, connected: false, running: false, docked: false },
      { onChats: true, connected: true, running: true, docked: false },
      { onChats: true, connected: true, running: true, docked: true }
    ]
    for (const input of elsewhere) expect(liveCallTarget(input)).toBe('window')
  })
})
