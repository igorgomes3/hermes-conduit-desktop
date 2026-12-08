import { beforeEach, describe, expect, it } from 'vitest'
import { chatDraft, draftStoreKey } from '../src/renderer/src/state/composerDrafts'
import { clearComposerHistory, dropHost, moveHost, noteSent, recallStep } from '../src/renderer/src/state/composerHistory'

/** The key the composer uses for a chat, as its box does (Composer.tsx). */
const key = (host: string, chat = 's1') => draftStoreKey(host, chatDraft('default', chat))

/** Up from an empty box: what was sent from this key last. */
const up = (k: string) => recallStep(k, '', -1, { start: 0, end: 0 })

/** Every message an empty box's Up walks back through, newest first. */
const walkBack = (k: string) => {
  const seen: string[] = []
  let text = ''
  for (let next = up(k); next !== null; next = recallStep(k, text, -1, { start: 0, end: 0 })) {
    text = next
    seen.push(next)
  }
  return seen
}

beforeEach(() => clearComposerHistory())

describe('a host that signs out (desktop#1450)', () => {
  it("drops its own recall history, and no other host's", () => {
    noteSent(key('https://one'), 'sent on one')
    noteSent(key('https://one:8443'), 'sent on the other port')
    noteSent(key('https://two'), 'sent on two')
    dropHost('https://one')
    expect(up(key('https://one'))).toBeNull()
    expect(up(key('https://one:8443'))).toBe('sent on the other port')
    expect(up(key('https://two'))).toBe('sent on two')
  })

  it('ends a walk in progress on that host', () => {
    noteSent(key('https://one'), 'first')
    noteSent(key('https://one'), 'second')
    expect(up(key('https://one'))).toBe('second')
    dropHost('https://one')
    // Signing back in under the same address must not bring the old walk or its words back.
    expect(up(key('https://one'))).toBeNull()
  })
})

describe('a host moved by Edit Connection (desktop#1450)', () => {
  it('keeps what was sent there under the new address', () => {
    noteSent(key('https://one'), 'before the move')
    moveHost('https://one', 'https://moved')
    expect(up(key('https://one'))).toBeNull()
    expect(up(key('https://moved'))).toBe('before the move')
  })

  it("merges with history already under the new address, newest last and without repeating a join", () => {
    noteSent(key('https://moved'), 'older')
    noteSent(key('https://moved'), 'shared')
    noteSent(key('https://one'), 'shared')
    noteSent(key('https://one'), 'newer')
    moveHost('https://one', 'https://moved')
    expect(walkBack(key('https://moved'))).toEqual(['newer', 'shared', 'older'])
  })

  it('caps the moved history at what the box keeps', () => {
    for (let i = 0; i < 60; i++) noteSent(key('https://one'), `message ${i}`)
    moveHost('https://one', 'https://moved')
    const walked = walkBack(key('https://moved'))
    expect(walked).toHaveLength(50)
    expect(walked[0]).toBe('message 59')
    expect(walked.at(-1)).toBe('message 10')
  })

  it('does not carry a walk from either address into the moved box', () => {
    noteSent(key('https://one'), 'one')
    noteSent(key('https://one'), 'two')
    // Mid-walk on the old address, and one left under the new one from before.
    expect(up(key('https://one'))).toBe('two')
    noteSent(key('https://moved'), 'kept there')
    noteSent(key('https://moved'), 'kept there too')
    expect(up(key('https://moved'))).toBe('kept there too')
    moveHost('https://one', 'https://moved')
    // Down from the text a walk showed used to go on to the draft: after the move it is no walk, so the field keeps it.
    expect(recallStep(key('https://moved'), 'kept there too', 1, { start: 14, end: 14 })).toBeNull()
  })

  it('leaves everything alone when the address did not change', () => {
    noteSent(key('https://one'), 'still here')
    moveHost('https://one', 'https://one')
    expect(up(key('https://one'))).toBe('still here')
  })
})
