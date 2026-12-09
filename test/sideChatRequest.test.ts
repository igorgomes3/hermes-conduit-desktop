import { describe, expect, it } from 'vitest'
import { rebaseRequestCount, rebaseSideChatRequest, type WaitingRequest } from '../src/renderer/src/state/sideChatRequest'

// Issue 1501: a call that draws the home chat while its side chat is still being decided dispatches a request with
// the home chat's finished-turn count, while its reply is matched against the chat it went into. Every live call
// (GPT, Gemini, Grok, Local) re-bases the request through this helper when the chat is decided.

describe('re-basing a request on the chat it went into (issue 1501)', () => {
  it('moves a waiting request to the decided chat and remembers it', () => {
    const drawn = { current: null as string | null | undefined }
    const request: WaitingRequest = { from: 5, started: false }
    rebaseSideChatRequest(drawn, 'side-1', request, 0)
    expect(request.from).toBe(0)
    expect(drawn.current).toBe('side-1')
  })

  it('leaves the count alone when the chat does not change', () => {
    const drawn = { current: 'side-1' as string | null | undefined }
    const request: WaitingRequest = { from: 1, started: false }
    rebaseSideChatRequest(drawn, 'side-1', request, 7)
    expect(request.from).toBe(1)
    expect(drawn.current).toBe('side-1')
  })

  it('leaves a request the earlier chat already began answering untouched', () => {
    const drawn = { current: null as string | null | undefined }
    const request: WaitingRequest = { from: 5, started: true }
    rebaseSideChatRequest(drawn, 'side-1', request, 0)
    expect(request.from).toBe(5)
  })

  it('leaves an in-flight request alone when the chat goes to null (a mode switch)', () => {
    const drawn = { current: 'c1' as string | null | undefined }
    const request: WaitingRequest = { from: 3, started: false }
    rebaseSideChatRequest(drawn, null, request, 0)
    expect(request.from).toBe(3)
    expect(drawn.current).toBeNull()
  })

  it('treats a prop the call omits as the undecided chat, so the next chat is the switch', () => {
    const drawn = { current: undefined as string | null | undefined }
    const request: WaitingRequest = { from: 4, started: false }
    rebaseSideChatRequest(drawn, undefined, request, 9)
    expect(request.from).toBe(4)
    expect(drawn.current).toBeNull()
    rebaseSideChatRequest(drawn, 'side-1', request, 0)
    expect(request.from).toBe(0)
  })

  it('does nothing without a request', () => {
    const drawn = { current: null as string | null | undefined }
    rebaseSideChatRequest(drawn, 'side-1', null, 0)
    expect(drawn.current).toBe('side-1')
  })
})

describe('the switch as a reply effect sees it (issue 1501)', () => {
  it('re-bases a waiting request when the drawn count falls below its baseline', () => {
    const request: WaitingRequest = { from: 5, started: false }
    expect(rebaseRequestCount(request, 0)).toBe(true)
    expect(request.from).toBe(0)
  })

  it('leaves the baseline alone at the same count, and at the count of a finished turn', () => {
    const request: WaitingRequest = { from: 5, started: false }
    expect(rebaseRequestCount(request, 5)).toBe(false)
    expect(rebaseRequestCount(request, 6)).toBe(false)
    expect(request.from).toBe(5)
  })

  it('never moves a request the earlier chat already began answering', () => {
    const request: WaitingRequest = { from: 5, started: true }
    expect(rebaseRequestCount(request, 0)).toBe(false)
    expect(request.from).toBe(5)
  })
})
