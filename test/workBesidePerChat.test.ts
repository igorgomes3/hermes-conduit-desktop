// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from './hookHarness'
import { useKeptBeside } from '../src/renderer/src/state/useKeptBeside'
import { openWorkLink } from '../src/renderer/src/state/workLinks'

const app = readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
const chatWindow = readFileSync(join(__dirname, '../src/renderer/src/components/ChatWindow.tsx'), 'utf8')

describe('the workstream open in a Bot Chat’s Work panel (desktop#1416)', () => {
  it('is kept for that chat, by dashboard and chat, until Back', () => {
    const hook = renderHook(({ host, chat }: { host: string; chat: string }) => useKeptBeside(host, chat), { host: 'h', chat: 'bot-1' })
    const w3 = { id: 'w3', profile: 'carl', title: 'W3' }
    act(() => hook.result()[1](w3))
    expect(hook.result()[0]).toEqual(w3)
    // Another bot's chat has none; coming back finds it.
    hook.rerender({ host: 'h', chat: 'bot-2' })
    expect(hook.result()[0]).toBeNull()
    hook.rerender({ host: 'h', chat: 'bot-1' })
    expect(hook.result()[0]).toEqual(w3)
    // The same chat id on another dashboard is another chat.
    hook.rerender({ host: 'other', chat: 'bot-1' })
    expect(hook.result()[0]).toBeNull()
    hook.rerender({ host: 'h', chat: 'bot-1' })
    act(() => hook.result()[1](null))
    hook.rerender({ host: 'h', chat: 'bot-2' })
    hook.rerender({ host: 'h', chat: 'bot-1' })
    expect(hook.result()[0]).toBeNull()
    hook.unmount()
  })

  it('is the one hook both windows keep it with', () => {
    // A guard against a second copy of the per-chat map coming back beside the hook.
    for (const source of [app, chatWindow]) expect(source).not.toMatch(/besideByChat/)
  })
})

describe('openWorkLink', () => {
  const base = { inBotChat: true, sessionId: 'w9', currentSessionId: 'bot-1', targetProfile: 'carl', currentProfile: 'carl' }

  it('opens a known workstream in the panel without reading the list', () => {
    const reload = vi.fn()
    const inPanel = vi.fn()
    openWorkLink({ ...base, isWorkstream: true, reload, inPanel, elsewhere: vi.fn() })
    expect(inPanel).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reads the list once for a bare ref the list doesn’t name yet, and opens it in the panel when it does now', async () => {
    const inPanel = vi.fn()
    const elsewhere = vi.fn()
    const reload = vi.fn(async () => ({ sessionIds: ['w9'] }))
    openWorkLink({ ...base, isWorkstream: false, reload, inPanel, elsewhere })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(reload).toHaveBeenCalledOnce()
    expect(inPanel).toHaveBeenCalledOnce()
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('opens elsewhere when the fresh list still doesn’t name it, or the read fails', async () => {
    for (const reload of [vi.fn(async () => ({ sessionIds: ['w1'] })), vi.fn(async () => null), vi.fn(async () => Promise.reject(new Error('x')))]) {
      const elsewhere = vi.fn()
      openWorkLink({ ...base, isWorkstream: false, reload, inPanel: vi.fn(), elsewhere })
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(elsewhere).toHaveBeenCalledWith(false)
    }
  })

  it('opens nothing when the reader left the chat before the read landed', async () => {
    let shown = true
    const inPanel = vi.fn()
    const elsewhere = vi.fn()
    openWorkLink({ ...base, isWorkstream: false, reload: async () => ({ sessionIds: ['w9'] }), stillShown: () => shown, inPanel, elsewhere })
    shown = false
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(inPanel).not.toHaveBeenCalled()
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('never reads the list outside a Bot Chat or for another bot’s chat', () => {
    for (const args of [{ ...base, inBotChat: false }, { ...base, targetProfile: 'other' }]) {
      const reload = vi.fn()
      const elsewhere = vi.fn()
      openWorkLink({ ...args, isWorkstream: false, reload, inPanel: vi.fn(), elsewhere })
      expect(reload).not.toHaveBeenCalled()
      expect(elsewhere).toHaveBeenCalledWith(false)
    }
  })
})
