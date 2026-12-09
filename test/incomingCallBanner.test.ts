// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CallNotice, CallNoticeAction } from '../src/shared/ipc'
import type { Ring } from '../src/renderer/src/state/rings'

vi.mock('../src/renderer/src/components/BotsHome', () => ({
  BotAvatar: ({ bot, size }: { bot: { name: string }; size: number }) => createElement('span', { className: 'bot-avatar', 'data-bot': bot.name, 'data-size': size })
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const shown: CallNotice[] = []
const closed: string[] = []
let press: (action: CallNoticeAction) => void = () => {}
const showWindow = vi.fn()
let focused = true

let IncomingCall: unknown
beforeAll(async () => {
  Object.assign(window, {
    conduit: {
      platform: 'darwin',
      window: { show: showWindow },
      callNotice: {
        show: (notice: CallNotice) => void shown.push(notice),
        close: (id: string) => void closed.push(id),
        onAction: (listener: (action: CallNoticeAction) => void) => {
          press = listener
          return () => {
            press = () => {}
          }
        }
      }
    },
    // No tone in a test.
    AudioContext: undefined
  })
  document.hasFocus = () => focused
  const path = '../src/renderer/src/components/IncomingCall.tsx'
  ;({ IncomingCall } = (await import(/* @vite-ignore */ path)) as { IncomingCall: unknown })
})

const ring: Ring = { id: 'r1', profile: 'atlas', kind: 'approval', name: 'Atlas', heading: '', body: '', reason: 'A command needs your OK', title: 'Trip to Lisbon', sessionIds: ['s1'], at: 1, state: 'ringing', reportsMiss: false }
const bot = { name: 'atlas', title: 'Atlas', pinned: false, hidden: false, isDefault: false, hasAvatar: true, face: 0 }

let root: Root | null = null
let host: HTMLElement
function mount(props: Record<string, unknown> = {}) {
  const onAnswer = vi.fn()
  const onDecline = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(createElement(IncomingCall as never, { ring, bot, chat: 'Trip to Lisbon', onAnswer, onDecline, ...props } as never)))
  return { onAnswer, onDecline }
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  shown.length = 0
  closed.length = 0
  focused = true
  showWindow.mockClear()
})

/** Issue 1391: the banner says who calls, in which chat and why; behind another app it is a notification with buttons. */
describe('a call ringing on this computer', () => {
  it("draws the bot's picture, the chat's name and what the call is about", () => {
    mount()
    const banner = host.querySelector('.incoming-call')!
    expect(banner.querySelector('.bot-avatar')?.getAttribute('data-bot')).toBe('atlas')
    expect(banner.querySelector('strong')?.textContent).toBe('Atlas wants to talk')
    expect(banner.querySelector('.incoming-call-chat')?.textContent).toBe('Trip to Lisbon')
    expect(banner.querySelector('.meta')?.textContent).toBe('A command needs your OK')
  })

  it('draws no picture or chat line it has none for', () => {
    mount({ bot: undefined, chat: '' })
    expect(host.querySelector('.bot-avatar')).toBeNull()
    expect(host.querySelector('.incoming-call-chat')).toBeNull()
  })

  it('shows no notification while the window is in front, and one once it is left', () => {
    mount()
    expect(shown).toEqual([])
    focused = false
    act(() => void window.dispatchEvent(new Event('blur')))
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(shown).toEqual([{ id: 'r1', title: 'Atlas wants to talk', chat: 'Trip to Lisbon', reason: 'A command needs your OK', answer: 'Answer', decline: 'Decline' }])
  })

  it("answers and declines from the notification's buttons, and a click brings the window", () => {
    focused = false
    const { onAnswer, onDecline } = mount()
    expect(shown).toHaveLength(1)
    act(() => press({ id: 'other', what: 'answer' }))
    expect(onAnswer).not.toHaveBeenCalled()
    act(() => press({ id: 'r1', what: 'open' }))
    expect(showWindow).toHaveBeenCalledOnce()
    act(() => press({ id: 'r1', what: 'decline' }))
    expect(onDecline).toHaveBeenCalledWith(false)
    act(() => press({ id: 'r1', what: 'answer' }))
    expect(onAnswer).toHaveBeenCalledOnce()
  })

  it('asks for another once the system put the first away and the window is left again', () => {
    focused = false
    const { onAnswer, onDecline } = mount()
    expect(shown).toHaveLength(1)
    act(() => press({ id: 'r1', what: 'gone' }))
    expect(onAnswer).not.toHaveBeenCalled()
    expect(onDecline).not.toHaveBeenCalled()
    expect(showWindow).not.toHaveBeenCalled()
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(shown).toHaveLength(2)
  })

  it("shows the notification again once the chat's name is known", () => {
    focused = false
    mount({ chat: '' })
    expect(shown.map(n => n.chat)).toEqual([''])
    act(() => root!.render(createElement(IncomingCall as never, { ring, bot, chat: 'Trip to Lisbon', onAnswer: () => {}, onDecline: () => {} } as never)))
    expect(closed).toEqual(['r1'])
    expect(shown.map(n => n.chat)).toEqual(['', 'Trip to Lisbon'])
    // The same name again changes nothing.
    act(() => root!.render(createElement(IncomingCall as never, { ring, bot, chat: 'Trip to Lisbon', onAnswer: () => {}, onDecline: () => {} } as never)))
    expect(shown).toHaveLength(2)
  })

  it('takes its notification down when the ring settles', () => {
    focused = false
    mount()
    act(() => root?.unmount())
    root = null
    expect(closed).toEqual(['r1'])
  })
})
