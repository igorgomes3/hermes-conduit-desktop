// @vitest-environment happy-dom
import { act, createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
vi.mock('../src/renderer/src/state/voiceList', () => ({
  archiveClassicChat: async () => undefined,
  tagVoiceSession: async () => undefined
}))
// Whether the chat a call starts from is long, as the host would answer it; the chats asked about.
// `later`: the answer is held until the test resolves it (`answerLater`).
let long = true
let later = false
let answerLater: ((on: boolean) => void) | null = null
const asked: (string | null | undefined)[] = []
vi.mock('../src/renderer/src/state/callSideChat', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/callSideChat')>()),
  callWantsSideChat: async (_profile: string | undefined, chatId: string | null | undefined) => {
    asked.push(chatId)
    if (!later) return long
    return await new Promise<boolean>(resolve => (answerLater = resolve))
  }
}))
// The live call's props as it was last drawn.
type Drawn = {
  chatId?: string | null
  requestChatId?: string | null
  sideChatId?: string | null
  resume?: { callId: string; from: number }
  onSay: (words: string) => Promise<boolean>
  onLeft?: (requests: string[]) => void
}
let drawn: Drawn | null = null
// What the call still holds for the chat when it ends: handed over as it unmounts, as a live call does.
const pending: string[] = []
vi.mock('../src/renderer/src/components/GptLiveCall', async () => {
  const { useEffect } = await import('react')
  return {
    GptLiveCall: (props: Drawn) => {
      drawn = props
      useEffect(() => () => {
        if (pending.length) props.onLeft?.(pending.splice(0))
      }, [])
      return null
    }
  }
})
// The side chat: its sends, and the chat they make.
const sideSends: string[] = []
let bridgeOn = false
let bridgeMounts = 0
// Whether the side chat has a reply running, and a way to draw the bridge again with it (`sideRuns`).
let sideRuns = false
let bridgeEmit: (() => void) | null = null
// A send whose created-chat answer is held, as while the gateway still makes the side chat (`holdSend`).
let holdSend: Promise<void> | null = null
vi.mock('../src/renderer/src/components/CallChatBridge', async () => {
  const { TranscriptStore } = await import('../src/renderer/src/state/transcriptStore')
  const { emptyTranscript } = await import('../src/renderer/src/state/transcript')
  const store = new TranscriptStore(emptyTranscript)
  return {
    CallChatBridge: ({ onData, onCreated }: { onData: (data: unknown) => void; onCreated?: (id: string) => void }) => {
      useEffect(() => {
        bridgeOn = true
        bridgeMounts++
        bridgeEmit = () =>
          onData({
            store, liveId: 'side-live', storedId: null, running: sideRuns, stop: () => undefined, noteCorrection: () => undefined,
            send: async (text: string) => {
              sideSends.push(text)
              if (holdSend) await holdSend
              onCreated?.('side-1')
              return 'side-1'
            }
          })
        bridgeEmit()
        return () => {
          bridgeOn = false
          bridgeEmit = null
          onData(null)
        }
      }, [])
      return null
    }
  }
})

import { consentKey } from '../src/renderer/src/state/consent'
import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface ChatCallState {
  calling: boolean
  start: (ringId?: string) => void
  end: () => void
  resume: (callId: string, call: { engine: string | null; turns: { role: 'user' | 'assistant'; text: string }[]; count: number }) => void
  view: (late: { requests: unknown[]; onSend: (text: string) => Promise<boolean | string> }) => unknown
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

const homeSends: string[] = []
const notices: string[] = []
function mount() {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  let setChat: (id: string) => void = () => undefined
  let setRunning: (on: boolean) => void = () => undefined
  const root = createRoot(document.createElement('div'))
  const Probe = () => {
    const [chatId, setChatId] = useState('chat-1')
    // Whether the chat has a reply running, as another turn's would be.
    const [running, setRun] = useState(false)
    setChat = setChatId
    setRunning = setRun
    call = useChatCall({
      profile: 'work', chatId, liveId: chatId, connected: true, store, running, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: (message: string) => notices.push(message)
    })
    return call.view({
      requests: [],
      onSend: async (text: string) => {
        homeSends.push(text)
        return true
      }
    }) as null
  }
  act(() => root.render(createElement(Probe)))
  return {
    call: () => call,
    setChat: (id: string) => setChat(id),
    setRunning: (on: boolean) => setRunning(on),
    unmount: () => act(() => root.unmount())
  }
}
const settle = () => act(async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
})

afterEach(() => {
  localStorage.clear()
  drawn = null
  long = true
  later = false
  answerLater = null
  asked.length = 0
  sideSends.length = 0
  homeSends.length = 0
  notices.length = 0
  bridgeMounts = 0
  holdSend = null
  sideRuns = false
  bridgeEmit = null
})

describe("a long chat's call runs its requests in a side chat (notifier issue 1247)", () => {
  it('asks about the chat the call starts in, even when that chat was picked in the same click', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => {
      view.setChat('chat-2')
      view.call().start()
    })
    await settle()
    expect(asked).toEqual(['chat-2'])
    view.unmount()
  })

  it("has no request chat while it decides, then the side chat's once made; a short chat's is the chat", async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    expect(drawn?.requestChatId).toBeNull()
    await settle()
    expect(drawn?.requestChatId).toBeNull()
    act(() => void drawn?.onSay('Check the build'))
    await settle()
    expect(sideSends[0]).toContain('Check the build')
    expect(homeSends).toEqual([])
    expect(drawn).toMatchObject({ requestChatId: 'side-1', sideChatId: 'side-1', chatId: 'chat-1' })
    act(() => view.call().end())
    long = false
    act(() => view.call().start())
    await settle()
    expect(drawn?.requestChatId).toBe('chat-1')
    view.unmount()
  })

  it('sends what the call left at hang-up into its side chat, not the chat', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    act(() => void drawn?.onSay('First'))
    await settle()
    pending.push('Then this')
    act(() => view.call().end())
    await settle()
    expect(sideSends.at(-1)).toContain('Then this')
    expect(homeSends).toEqual([])
    // The same side chat, kept through the hang-up: a remount would forget a reply still running.
    expect(bridgeMounts).toBe(1)
    await settle()
    expect(bridgeOn).toBe(false)
    view.unmount()
  })

  it('sends a side chat’s leftover into that side chat while the side chat is still being made', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    // The side chat's first send is still on its way: its id, and so the chat's, is not known yet.
    let release: () => void = () => undefined
    holdSend = new Promise<void>(resolve => (release = resolve))
    act(() => void drawn?.onSay('First'))
    await settle()
    expect(drawn?.sideChatId).toBeNull()
    // A second request waits behind the first; the call ends before the id arrives.
    pending.push('Then this')
    act(() => view.call().end())
    await settle()
    // Not dropped, and not put in the chat: it goes into the side chat once that one is made.
    release()
    await settle()
    expect(sideSends.at(-1)).toContain('Then this')
    expect(homeSends).toEqual([])
    view.unmount()
  })

  it('keeps the side chat’s remaining leftovers there when its id arrives after the first went', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    // The side chat's first send is still on its way: its id, and so the chat's, is not known yet.
    let release: () => void = () => undefined
    holdSend = new Promise<void>(resolve => (release = resolve))
    act(() => void drawn?.onSay('First'))
    await settle()
    expect(drawn?.sideChatId).toBeNull()
    // Two requests wait behind it; the call ends before the id arrives.
    pending.push('Then this', 'And that')
    act(() => view.call().end())
    await settle()
    // The first goes at hang-up; its answer, and the side chat's id with it, is still held.
    expect(sideSends.at(-1)).toContain('Then this')
    release()
    await settle()
    // The same side chat is kept: its id arrived in the bridge's answer, behind the held send.
    expect(bridgeMounts).toBe(1)
    // The id arriving names the side chat for the rest too: its reply ends, and the next one goes there.
    sideRuns = true
    act(() => bridgeEmit?.())
    await settle()
    sideRuns = false
    act(() => bridgeEmit?.())
    await settle()
    expect(sideSends.at(-1)).toContain('And that')
    expect(homeSends).toEqual([])
    expect(notices).toEqual([])
    view.unmount()
  })

  it('keeps the leftovers its side chat’s when its id arrives while a reply runs', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    // The side chat's first send is still on its way, and its turn starts behind it.
    let release: () => void = () => undefined
    holdSend = new Promise<void>(resolve => (release = resolve))
    act(() => void drawn?.onSay('First'))
    await settle()
    expect(drawn?.sideChatId).toBeNull()
    sideRuns = true
    act(() => bridgeEmit?.())
    await settle()
    // Nothing goes at hang-up: the side chat's turn runs. The call ends before the id arrives.
    pending.push('Then this', 'And that')
    act(() => view.call().end())
    await settle()
    expect(sideSends.filter(text => text.includes('Then this'))).toEqual([])
    release()
    await settle()
    // The same side chat is kept: its id arrived in the bridge's answer, behind the held send.
    expect(bridgeMounts).toBe(1)
    // The turn ends: the first goes, and the second waits for its reply (the flush counts this turn).
    sideRuns = false
    act(() => bridgeEmit?.())
    await settle()
    expect(sideSends.filter(text => text.includes('Then this'))).toHaveLength(1)
    expect(sideSends.filter(text => text.includes('And that'))).toHaveLength(0)
    // Its reply runs and ends: the second goes only then.
    sideRuns = true
    act(() => bridgeEmit?.())
    await settle()
    expect(sideSends.filter(text => text.includes('And that'))).toHaveLength(0)
    sideRuns = false
    act(() => bridgeEmit?.())
    await settle()
    expect(sideSends.filter(text => text.includes('And that'))).toHaveLength(1)
    expect(homeSends).toEqual([])
    expect(notices).toEqual([])
    view.unmount()
  })

  it('keeps what a call left for the chat when a newer call decides on a side chat of its own', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    // A short chat's call stays in the chat; a reply is running when it ends, so what it left waits.
    long = false
    act(() => view.call().start())
    await settle()
    act(() => view.setRunning(true))
    pending.push('Then this')
    act(() => view.call().end())
    await settle()
    expect(homeSends).toEqual([])
    // A newer call in the same chat, which now is long, runs in a side chat of its own.
    long = true
    act(() => view.call().start())
    await settle()
    expect(asked).toContain('chat-1')
    // What the earlier call left was the chat's: the newer call's side chat neither takes nor drops it.
    expect(homeSends).toEqual([])
    expect(sideSends).toEqual([])
    expect(notices).toEqual([])
    act(() => view.setRunning(false))
    act(() => view.call().end())
    await settle()
    expect(homeSends).toEqual(['Then this'])
    expect(sideSends).toEqual([])
    expect(notices).toEqual([])
    view.unmount()
  })

  it('says so, and sends nothing, when side-chat leftovers are pending and a newer call starts', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    act(() => void drawn?.onSay('First'))
    await settle()
    // The first goes at hang-up; the second waits on its reply, still its side chat's.
    pending.push('Then this', 'And that')
    act(() => view.call().end())
    await settle()
    expect(sideSends.at(-1)).toContain('Then this')
    act(() => view.call().start())
    await settle()
    expect(notices).toHaveLength(1)
    expect(homeSends).toEqual([])
    expect(sideSends.filter(text => text.includes('And that'))).toEqual([])
    view.unmount()
  })

  it('refuses a side chat call’s request a newer call overtook, rather than sending it to the chat', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    act(() => void drawn?.onSay('First'))
    await settle()
    expect(sideSends).toHaveLength(1)
    act(() => {
      drawn?.onSay('Overtaken')
      view.call().start()
    })
    await settle()
    expect(sideSends).toHaveLength(1)
    expect(homeSends).toEqual([])
    expect(notices).toHaveLength(1)
    view.unmount()
  })

  it('keeps the leftovers with the main chat when the call ends before the check answers', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    later = true
    const view = mount()
    act(() => view.call().start())
    expect(drawn?.requestChatId).toBeNull()
    pending.push('Then this')
    act(() => view.call().end())
    await settle()
    expect(homeSends).toEqual(['Then this'])
    expect(sideSends).toEqual([])
    // The answer comes after the hang-up: the call is over, so no side chat is made for it.
    act(() => answerLater?.(true))
    await settle()
    expect(sideSends).toEqual([])
    expect(bridgeMounts).toBe(0)
    expect(asked).toEqual(['chat-1'])
    view.unmount()
  })
})

describe("a resumed call from a long chat runs its requests in a side chat (issue 3916)", () => {
  it('asks about the chat it continues and sends there, the chat staying its home', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().resume('desktop-call', {
      engine: 'gpt-live', turns: [{ role: 'user', text: 'Before' }], count: 1
    }))
    await settle()
    expect(asked).toEqual(['chat-1'])
    act(() => void drawn?.onSay('After'))
    await settle()
    expect(sideSends[0]).toContain('After')
    expect(homeSends).toEqual([])
    expect(drawn).toMatchObject({ requestChatId: 'side-1', sideChatId: 'side-1', chatId: 'chat-1' })
    expect(drawn?.resume).toMatchObject({ callId: 'desktop-call', from: 1 })
    view.unmount()
  })

  it("keeps a short chat's resumed call in the chat", async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    long = false
    const view = mount()
    act(() => view.call().resume('desktop-call', {
      engine: 'gpt-live', turns: [{ role: 'user', text: 'Before' }], count: 1
    }))
    await settle()
    expect(asked).toEqual(['chat-1'])
    expect(drawn?.requestChatId).toBe('chat-1')
    view.unmount()
  })
})
