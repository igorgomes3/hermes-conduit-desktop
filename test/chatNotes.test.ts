// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import { useTranscript } from '../src/renderer/src/state/transcriptStore'
import {
  addChatNote,
  chatNotes,
  forgetChatNote,
  forgetChatNotes,
  MAX_CHAT_NOTES,
  reanchorChatNotes,
  rememberChatNotes,
  withChatNotes,
  withoutChatNote,
  type ChatNote
} from '../src/renderer/src/state/chatNotes'
import { forgetBackgroundJobs } from '../src/renderer/src/state/backgroundJobs'
import { addOutput, applyEvent, emptyTranscript, fromHistory, prependOlder, type TranscriptItem, type TranscriptState } from '../src/renderer/src/state/transcript'

type Event = { type: string; session_id?: string; payload?: unknown }
let listeners: ((event: Event) => void)[] = []
let resumes: Record<string, unknown[]> = {}
let heldBtw: (() => void) | null = null
let heldBackground: (() => void) | null = null
/** A background send that waits for the test to answer the call (to race the completion event). */
let holdBackground = false
let backgroundResult: Record<string, unknown> = { task_id: 'bg_started' }
/** Added to the live session a resume hands back, so a chat can come back under another one. */
let liveSuffix = ''
/** The chats whose resume says a turn is still running. */
let resumesRunning: Record<string, boolean> = {}

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  forgetChatNotes()
  forgetBackgroundJobs()
  listeners = []
  resumes = {}
  heldBtw = null
  heldBackground = null
  holdBackground = false
  backgroundResult = { task_id: 'bg_started' }
  liveSuffix = ''
  resumesRunning = {}
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: (method: string, params: Record<string, unknown>) => {
      if (method === 'session.resume') {
        const id = String(params.session_id)
        return Promise.resolve({
          ok: true,
          result: { session_id: `live-${id}${liveSuffix}`, stored_session_id: id, messages: resumes[id] ?? [], running: resumesRunning[id] === true }
        })
      }
      if (method === 'prompt.btw') return new Promise(resolve => (heldBtw = () => resolve({ ok: true, result: { task_id: 'btw_started' } })))
      if (method === 'prompt.background') {
        if (!holdBackground) return Promise.resolve({ ok: true, result: backgroundResult })
        return new Promise(resolve => (heldBackground = () => resolve({ ok: true, result: backgroundResult })))
      }
      return Promise.resolve({ ok: true, result: {} })
    },
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: (listener: (event: Event) => void) => {
      listeners.push(listener)
      return () => (listeners = listeners.filter(l => l !== listener))
    }
  }
})

let mounted: { unmount: () => void }[] = []
afterEach(() => {
  mounted.forEach(hook => hook.unmount())
  mounted = []
})

/** Stored rows as Hermes sends them, each with its row id. */
const rows = (from: number, ...texts: string[]) =>
  texts.flatMap((text, i) => [
    { role: 'user', content: text, row_id: from + 2 * i },
    { role: 'assistant', content: `re: ${text}`, row_id: from + 2 * i + 1 }
  ])
const words = (state: { items: { kind: string; text?: string }[] }) => state.items.map(i => i.text ?? i.kind)
type Props = { storedId: string | null }
const chatInApp = ({ storedId }: Props) => {
  const chat = useChat(storedId, undefined, false, true, false, undefined, 'h1')
  return { ...chat, transcript: useTranscript(chat.transcriptStore) }
}
const mount = (props: Props) => {
  const rendered = renderHook(chatInApp, props)
  mounted.push(rendered)
  return rendered
}
const emit = (event: Event) => act(() => listeners.forEach(l => l(event)))

describe("a chat's own notes (issue 3394)", () => {
  it('come back when the chat is opened again, after the row they followed', async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/help', [])
    })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_1', text: 'Logs are clean.' } })
    expect(words(hook.result().transcript).length).toBe(4)
    // Hermes' rows have moved on meanwhile: a new turn after the notes.
    resumes.a = [...rows(1, 'one'), ...rows(3, 'two')]
    hook.rerender({ storedId: 'b' })
    await settle()
    expect(hook.result().transcript.items.some(item => item.kind === 'output')).toBe(false)
    hook.rerender({ storedId: 'a' })
    await settle()
    const kinds = hook.result().transcript.items.map(item => item.kind)
    expect(kinds).toEqual(['user', 'assistant', 'output', 'output', 'user', 'assistant'])
    expect(words(hook.result().transcript)[3]).toBe('Logs are clean.')
  })

  it('stay through a re-read of the open chat', async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/help', [])
    })
    await act(async () => {
      await hook.result().command('/compress', [])
    })
    // /help's note, then the compression's own.
    expect(words({ items: hook.result().transcript.items.filter(item => item.kind === 'output') })).toEqual([expect.stringContaining('Slash commands'), 'Nothing to compress.'])
  })

  it("from a command that ends after its chat was left go to that chat, not the one shown", async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    let running: Promise<unknown> = Promise.resolve()
    act(() => {
      running = hook.result().command('/btw what did we decide?', [])
    })
    await settle()
    hook.rerender({ storedId: 'b' })
    await settle()
    await act(async () => {
      heldBtw?.()
      await running
    })
    expect(hook.result().transcript.items.some(item => item.kind === 'output')).toBe(false)
    hook.rerender({ storedId: 'a' })
    await settle()
    // The waiting line is only for the chat on screen while the job runs; it isn't kept.
    expect(hook.result().transcript.items.map(item => item.kind)).toEqual(['user', 'assistant'])
  })

  it('from a command that ends after its chat was left and opened again are drawn there', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    let running: Promise<unknown> = Promise.resolve()
    act(() => {
      running = hook.result().command('/btw what did we decide?', [])
    })
    await settle()
    hook.rerender({ storedId: 'b' })
    await settle()
    hook.rerender({ storedId: 'a' })
    await settle()
    await act(async () => {
      heldBtw?.()
      await running
    })
    expect(hook.result().transcript.items.map(item => item.kind)).toEqual(['user', 'assistant', 'output'])
  })

  it("from a /btw whose answer comes after its chat was left are kept for that chat", async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      const running = hook.result().command('/btw what did we decide?', [])
      heldBtw?.()
      await running
    })
    hook.rerender({ storedId: 'b' })
    await settle()
    emit({ type: 'btw.complete', session_id: 'live-a', payload: { task_id: 'btw_1', text: 'Ship on Friday.' } })
    expect(hook.result().transcript.items.some(item => item.kind === 'output')).toBe(false)
    hook.rerender({ storedId: 'a' })
    await settle()
    expect(hook.result().transcript.items.map(item => item.kind)).toEqual(['user', 'assistant', 'output'])
    expect(words(hook.result().transcript)[2]).toContain('Ship on Friday.')
  })

  it('from a /btw whose answer comes under an earlier live session are drawn while its chat is on screen', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      const running = hook.result().command('/btw what did we decide?', [])
      heldBtw?.()
      await running
    })
    // Back in the chat under another live session (a reaped runtime, say) before the answer comes.
    liveSuffix = '-2'
    hook.rerender({ storedId: 'b' })
    await settle()
    hook.rerender({ storedId: 'a' })
    await settle()
    emit({ type: 'btw.complete', session_id: 'live-a', payload: { task_id: 'btw_2', text: 'Never.' } })
    expect(words(hook.result().transcript).at(-1)).toContain('Never.')
    // A second answer under that session is drawn too.
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_3', text: 'Also never.' } })
    expect(words(hook.result().transcript).at(-1)).toContain('Also never.')
  })

  it('turns a /bg waiting line into its answer in place, once, without the job header', async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/bg check the logs', [])
    })
    const before = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ command: '/bg check the logs', text: 'Started in the background. The answer will appear here.', pending: true, job: 'bg_started' })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'Logs are clean.' } })
    const after = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ key: before[0]!.key, text: 'Logs are clean.' })
    expect(after[0]!.command).toBeUndefined()
    expect(after[0]!.pending).toBeUndefined()
    // The same completion after a reconnect is that one card, not another.
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'Logs are clean.' } })
    expect(hook.result().transcript.items.filter(item => item.kind === 'output')).toHaveLength(1)
    // Reopening draws the one clean answer, with its job kept for dedupe and no waiting line.
    hook.rerender({ storedId: 'b' })
    await settle()
    hook.rerender({ storedId: 'a' })
    await settle()
    const reopened = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(reopened).toHaveLength(1)
    expect(reopened[0]).toMatchObject({ text: 'Logs are clean.', job: 'bg_started' })
    expect(chatNotes('h1\ndefault\na').map(note => ({ text: note.text, job: note.job, command: note.command, pending: note.pending }))).toEqual([
      { text: 'Logs are clean.', job: 'bg_started', command: undefined, pending: undefined }
    ])
  })

  it('draws one /bg answer, not its old waiting line, when the answer comes while another chat shows', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/bg check the logs', [])
    })
    hook.rerender({ storedId: 'b' })
    await settle()
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'Logs are clean.' } })
    hook.rerender({ storedId: 'a' })
    await settle()
    const notes = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ text: 'Logs are clean.', job: 'bg_started' })
  })

  it('keeps a /bg answer that beats the call back, in the chat that sent it', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    backgroundResult = { task_id: 'bg_slow' }
    holdBackground = true
    let running: Promise<unknown> = Promise.resolve()
    act(() => {
      running = hook.result().command('/bg check the logs', [])
    })
    await settle()
    // The worker answered before `prompt.background` did, after the chat left the screen.
    hook.rerender({ storedId: 'b' })
    await settle()
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_slow', text: 'Logs are clean.' } })
    expect(hook.result().transcript.items.some(item => item.kind === 'output')).toBe(false)
    await act(async () => {
      heldBackground?.()
      await running
    })
    hook.rerender({ storedId: 'a' })
    await settle()
    const notes = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ text: 'Logs are clean.', job: 'bg_slow' })
    expect(notes[0]).not.toHaveProperty('pending')
  })

  it('keeps a running turn whole when an old note goes above its rows', async () => {
    resumes.a = rows(1, 'one')
    resumesRunning.a = true
    // The note followed a row older than the page this chat opened on: it draws above the page.
    addChatNote('h1\ndefault\na', { key: 'note-old', after: 'row-0', text: 'Old answer.', format: 'markdown', job: 'bg_old' })
    const hook = mount({ storedId: 'a' })
    await settle()
    expect(hook.result().transcript.items.map(item => item.key)).toEqual(['note-old', 'row-1', 'row-2'])
    // The note is before the turn, so the turn still begins after the old reply.
    expect(hook.result().transcript.turnFrom).toBe(3)
    // A reply delivered whole, with no deltas, is drawn: the old reply isn't taken for this turn's.
    emit({ type: 'message.complete', session_id: 'live-a', payload: { text: 'Fresh answer.' } })
    expect(words(hook.result().transcript).at(-1)).toBe('Fresh answer.')
    expect(hook.result().transcript.items.filter(item => item.kind === 'output')).toHaveLength(1)
  })

  it("doesn't let another command take a /bg waiting line", async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/bg check the logs', [])
    })
    await act(async () => {
      await hook.result().command('/help', [])
    })
    const before = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(before.map(item => (item as { job?: string }).job)).toEqual(['bg_started', undefined])
    expect((before[0] as { pending?: true }).pending).toBe(true)
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'Logs are clean.' } })
    const after = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(after.map(item => item.text)).toEqual(['Logs are clean.', expect.stringContaining('Slash commands')])
  })

  it('keeps an answer without a job id as its own note, never by guessing', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    backgroundResult = {}
    holdBackground = true
    const hook = mount({ storedId: 'a' })
    await settle()
    let running: Promise<unknown> = Promise.resolve()
    act(() => {
      running = hook.result().command('/bg check the logs', [])
    })
    await settle()
    await act(async () => {
      heldBackground?.()
      await running
    })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { text: 'An older gateway answer.' } })
    const outputs = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(outputs.map(item => ({ text: item.text, pending: (item as { pending?: true }).pending, job: (item as { job?: string }).job }))).toEqual([
      { text: 'Started in the background. The answer will appear here.', pending: true, job: undefined },
      { text: 'An older gateway answer.', pending: undefined, job: undefined }
    ])
    // The waiting line is only a line: a re-read drops it, and the answer stays.
    hook.rerender({ storedId: 'b' })
    await settle()
    hook.rerender({ storedId: 'a' })
    await settle()
    expect(hook.result().transcript.items.filter(item => item.kind === 'output').map(item => item.text)).toEqual(['An older gateway answer.'])
  })

  it('draws two /bg answers in send order when the later one finishes first', async () => {
    resumes.a = rows(1, 'one')
    resumes.b = rows(1, 'other')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/bg check the first log', [])
    })
    backgroundResult = { task_id: 'bg_second' }
    await act(async () => {
      await hook.result().command('/bg check the second log', [])
    })
    hook.rerender({ storedId: 'b' })
    await settle()
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_second', text: 'Second.' } })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'First.' } })
    hook.rerender({ storedId: 'a' })
    await settle()
    const outputs = hook.result().transcript.items.filter(item => item.kind === 'output')
    expect(outputs.map(item => item.text)).toEqual(['First.', 'Second.'])
    expect(outputs.map(item => (item as { job?: string }).job)).toEqual(['bg_started', 'bg_second'])
    // The kept order is the send order too, so another re-read doesn't swap them.
    expect(chatNotes('h1\ndefault\na').map(note => note.text)).toEqual(['First.', 'Second.'])
  })

  it('keeps send order when a re-read lands between two /bg completions', async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/bg check the first log', [])
    })
    backgroundResult = { task_id: 'bg_second' }
    await act(async () => {
      await hook.result().command('/bg check the second log', [])
    })
    // The later job finishes first, then the chat is read again with the earlier one still running.
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_second', text: 'Second.' } })
    await act(async () => {
      await hook.result().command('/compress', [])
    })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_started', text: 'First.' } })
    const outputs = (hook.result().transcript.items.filter(item => item.kind === 'output') as { text: string; job?: string }[]).filter(
      item => item.job
    )
    expect(outputs.map(item => item.text)).toEqual(['First.', 'Second.'])
    expect(outputs.map(item => item.job)).toEqual(['bg_started', 'bg_second'])
  })
})

describe("removing a chat's own note (issue 3696)", () => {
  it('takes it off the chat and this computer, so an open doesn\'t draw it again', async () => {
    resumes.a = rows(1, 'one')
    const hook = mount({ storedId: 'a' })
    await settle()
    await act(async () => {
      await hook.result().command('/help', [])
    })
    emit({ type: 'background.complete', session_id: 'live-a', payload: { task_id: 'bg_1', text: 'Logs are clean.' } })
    const notes = () => hook.result().transcript.items.filter(item => item.kind === 'output')
    const help = notes()[0]!.key
    act(() => hook.result().removeNote(help))
    expect(notes().map(note => note.text)).toEqual(['Logs are clean.'])
    expect(chatNotes('h1\ndefault\na').map(note => note.key)).not.toContain(help)

    hook.rerender({ storedId: 'b' })
    await settle()
    hook.rerender({ storedId: 'a' })
    await settle()
    expect(notes().map(note => note.text)).toEqual(['Logs are clean.'])
  })

  it('leaves the other chats\' notes and a chat with none left is dropped', () => {
    addChatNote('x', { text: 'one', format: 'plain' })
    addChatNote('y', { text: 'two', format: 'plain' })
    forgetChatNote(chatNotes('x')[0]!.key)
    expect(chatNotes('x')).toEqual([])
    expect(chatNotes('y').map(note => note.text)).toEqual(['two'])
  })
})

describe('withChatNotes', () => {
  const row = (key: string): TranscriptItem => ({ kind: 'user', key, text: key }) as TranscriptItem
  const state = (...items: TranscriptItem[]): TranscriptState => ({ items, running: false })
  const note = (key: string, after: string | null | undefined): ChatNote => ({ key, ...(after === undefined ? {} : { after }), text: key, format: 'plain' })

  it('puts each note after its row, at the end when the row is gone, never above an earlier note', () => {
    const placed = withChatNotes(state(row('row-1'), row('row-2'), row('row-3')), [note('n1', 'row-2'), note('n2', 'row-9'), note('n3', 'row-1'), note('n0', null)])
    expect(placed.items.map(i => i.key)).toEqual(['row-1', 'row-2', 'n1', 'row-3', 'n2', 'n3', 'n0'])
    expect(withChatNotes(state(row('row-1')), [note('n0', null)]).items.map(i => i.key)).toEqual(['n0', 'row-1'])
    expect(withChatNotes(state(row('row-1')), [note('late', undefined)]).items.map(i => i.key)).toEqual(['row-1', 'late'])
  })

  it('keeps a note above newer turns when a compaction re-ided the row it followed', () => {
    const note = (key: string, after: string): ChatNote => ({ key, after, text: key, format: 'plain' })
    // The note followed row-4 before the compaction; the kept tail is stored under 10.. again.
    const first = withChatNotes(state(row('row-10'), row('row-11'), row('row-12')), [note('note-1', 'row-4')])
    expect(first.items.map(i => i.key)).toEqual(['note-1', 'row-10', 'row-11', 'row-12'])
    // Two more turns, re-read: it stays above them.
    const reread = withChatNotes(state(row('row-10'), row('row-16')), [note('note-1', 'row-4')])
    expect(reread.items.map(i => i.key)).toEqual(['note-1', 'row-10', 'row-16'])
    // A second compression: both notes stay above its summary, in their order.
    const second = withChatNotes(state(row('row-20'), row('row-21'), row('row-22')), [note('note-1', 'row-4'), note('note-2', 'row-16')])
    expect(second.items.map(i => i.key)).toEqual(['note-1', 'note-2', 'row-20', 'row-21', 'row-22'])
    // A missing row with drawn rows on both sides: after the last older one.
    expect(withChatNotes(state(row('row-10'), row('row-12')), [note('note-3', 'row-11')]).items.map(i => i.key)).toEqual([
      'row-10',
      'note-3',
      'row-12'
    ])
  })

  it('still puts a note at the end when its anchor is not a stored row', () => {
    expect(withChatNotes(state(row('row-10')), [note('note-4', 'live-7')]).items.map(i => i.key)).toEqual(['row-10', 'note-4'])
  })

  it('puts a note above the drawn window when its anchor is older than it (desktop#1325)', () => {
    // A long chat's newest page, older pages still unread: the anchor row is not drawn.
    expect(withChatNotes(state(row('row-10'), row('row-12')), [note('note-5', 'row-4')]).items.map(i => i.key)).toEqual([
      'note-5',
      'row-10',
      'row-12'
    ])
    // A gap between two drawn rows: after the last older one, never at the end.
    expect(withChatNotes(state(row('row-10'), row('row-12'), row('row-14')), [note('note-8', 'row-11')]).items.map(i => i.key)).toEqual([
      'row-10',
      'note-8',
      'row-12',
      'row-14'
    ])
  })

  it('keeps old notes above a compaction summary, in order, never at the end (desktop#1325)', () => {
    const said = (id: number, kind: 'user' | 'assistant', text: string) => ({ kind, key: `row-${id}`, text }) as TranscriptItem
    // Two notes followed rows 4 and 6, which the summary folded in; the kept tail is re-stored under 10 and up.
    const drawn = withChatNotes(state(said(10, 'user', '[summary #1]'), said(11, 'user', 'Q2'), said(12, 'assistant', 'A2')), [
      note('note-a', 'row-4'),
      note('note-b', 'row-6')
    ])
    expect(drawn.items.map(i => i.key)).toEqual(['note-a', 'note-b', 'row-10', 'row-11', 'row-12'])
    // Read again with two more turns: they stay above the summary, not at the bottom beside the newest row.
    const reread = withChatNotes(state(said(10, 'user', '[summary #1]'), said(13, 'user', 'Q3'), said(14, 'assistant', 'A3')), [
      note('note-a', 'row-4'),
      note('note-b', 'row-6')
    ])
    expect(reread.items.map(i => i.key)).toEqual(['note-a', 'note-b', 'row-10', 'row-13', 'row-14'])
  })

  it('still puts a note at the end when its anchor is newer than every drawn row', () => {
    expect(withChatNotes(state(row('row-10'), row('row-12')), [note('note-9', 'row-20')]).items.map(i => i.key)).toEqual([
      'row-10',
      'row-12',
      'note-9'
    ])
  })

  it('places a note with no drawn anchor after the newest row older than its time', () => {
    const said = (id: number, time: number) => ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const steer = { key: 'note-steer', at: 150, text: 'Steer queued', format: 'plain', command: '/steer next' } as ChatNote
    expect(withChatNotes(state(said(1, 100), said(2, 200), said(3, 300)), [steer]).items.map(i => i.key)).toEqual([
      'row-1',
      'note-steer',
      'row-2',
      'row-3'
    ])
    const late = { key: 'note-late', at: 400, text: 'late', format: 'plain' } as ChatNote
    expect(withChatNotes(state(said(1, 100), said(2, 200)), [late]).items.map(i => i.key)).toEqual(['row-1', 'row-2', 'note-late'])
  })

  it('drops old steering receipts and unanchored duplicates when the chat is read', () => {
    const raw = [
      { key: 'note-steer', text: '⏩ Steer queued', format: 'plain', command: '/steer https://example.test' },
      { key: 'note-bg-copy', text: '[bg bg_1]\nDone.', format: 'plain' },
      { key: 'note-bg-again', text: '[bg bg_1]\nDone.', format: 'plain' },
      { key: 'note-bg-anchored', after: 'row-1', text: '[bg bg_1]\nDone.', format: 'plain' }
    ]
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['chat', raw]]))
    expect(chatNotes('chat').map(note => note.key)).toEqual(['note-bg-anchored'])
  })

  it('keeps one anchored copy of a legacy job, preferring the copy that can be placed', () => {
    const raw = [
      { key: 'note-plain', after: 'row-2', text: '[bg bg_7]\nDone.', format: 'markdown' },
      { key: 'note-best', after: 'row-1', afterSays: 'assistant\tDone.', text: '[bg bg_7]\nDone.', format: 'markdown' }
    ]
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['chat', raw]]))
    expect(chatNotes('chat')).toEqual([
      { key: 'note-best', after: 'row-1', afterSays: 'assistant\tDone.', job: 'bg_7', text: 'Done.', format: 'markdown' }
    ])
  })

  it('leaves a header without a job id, and a non-background receipt, whole', () => {
    const raw = [
      { key: 'note-literal', text: '[bg]\nKeep this body.', format: 'markdown' },
      { key: 'note-btw', command: '/btw what', text: 'Started in the background. The answer will appear here.', format: 'markdown' },
      { key: 'note-help', command: '/help', text: '[bg bg_7]\nKeep this too.', format: 'markdown' }
    ]
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['chat', raw]]))
    expect(chatNotes('chat').map(note => ({ text: note.text, job: note.job }))).toEqual([
      { text: '[bg]\nKeep this body.', job: undefined },
      { text: 'Started in the background. The answer will appear here.', job: undefined },
      { text: '[bg bg_7]\nKeep this too.', job: undefined }
    ])
  })

  it('keeps a new answer that literally starts with the old header', () => {
    addChatNote('chat', { key: 'note-new', text: '[bg bg_9]\nLiteral body.', format: 'markdown', job: 'bg_9', after: 'row-1' })
    expect(chatNotes('chat')).toEqual([
      { key: 'note-new', after: 'row-1', at: expect.any(Number), text: '[bg bg_9]\nLiteral body.', format: 'markdown', job: 'bg_9' }
    ])
  })

  it('lets a kept result settle a cached waiting line by key or by job', () => {
    const waiting = (key: string, job: string) => ({ kind: 'output', key, text: 'Started', format: 'markdown', job, pending: true }) as TranscriptItem
    const result = (key: string) => ({ key, after: 'row-1', text: 'Done.', format: 'markdown', job: 'bg_r' }) as ChatNote
    const same = withChatNotes(state(row('row-1'), waiting('note-r', 'bg_r')), [result('note-r')])
    expect(same.items.map(item => item.key)).toEqual(['row-1', 'note-r'])
    expect((same.items[1] as { pending?: true }).pending).toBeUndefined()
    const otherKey = withChatNotes(state(row('row-1'), waiting('note-old', 'bg_r')), [result('note-new')])
    expect(otherKey.items.map(item => item.key)).toEqual(['row-1', 'note-new'])
  })

  it('drops an old waiting line and keeps the answer without its [bg] header', () => {
    const raw = [
      { key: 'note-wait', after: 'row-1', command: '/bg check the logs', text: 'Started in the background. The answer will appear here.', format: 'markdown' },
      { key: 'note-answer', after: 'row-2', text: '[bg bg_9]\nAll clean.', format: 'markdown' }
    ]
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['chat', raw]]))
    expect(chatNotes('chat')).toEqual([
      { key: 'note-answer', after: 'row-2', job: 'bg_9', text: 'All clean.', format: 'markdown' }
    ])
    // Written back clean, so a re-read has nothing left to migrate.
    expect(JSON.parse(localStorage.getItem('conduit.chatNotes.v1')!)).toEqual([
      ['chat', [{ key: 'note-answer', after: 'row-2', job: 'bg_9', text: 'All clean.', format: 'markdown' }]]
    ])
  })

  it('drops a waiting line kept in another language', () => {
    localStorage.setItem(
      'conduit.chatNotes.v1',
      JSON.stringify([['chat', [{ key: 'note-wait', command: '/bg check', text: 'Iniciado em segundo plano. A resposta aparecerá aqui.', format: 'markdown' }]]])
    )
    expect(chatNotes('chat')).toEqual([])
  })

  it('keeps an output that says the waiting words under another command', () => {
    localStorage.setItem(
      'conduit.chatNotes.v1',
      JSON.stringify([['chat', [{ key: 'note-help', command: '/help', text: 'Started in the background. The answer will appear here.', format: 'plain' }]]])
    )
    expect(chatNotes('chat').map(note => note.text)).toEqual(['Started in the background. The answer will appear here.'])
  })

  it('settles each background answer in its own waiting line, in any order, once', () => {
    let state = addOutput(emptyTranscript, { command: '/bg one', text: 'Started', format: 'markdown', job: 'bg_1', pending: true })
    state = addOutput(state, { command: '/bg two', text: 'Started', format: 'markdown', job: 'bg_2', pending: true })
    state = addOutput(state, { text: 'Two.', format: 'markdown', job: 'bg_2' })
    expect(state.items.map(item => (item as { text?: string }).text)).toEqual(['Started', 'Two.'])
    state = addOutput(state, { text: 'One.', format: 'markdown', job: 'bg_1' })
    expect(state.items.map(item => (item as { text?: string }).text)).toEqual(['One.', 'Two.'])
    expect(addOutput(state, { text: 'One again.', format: 'markdown', job: 'bg_1' })).toBe(state)
  })

  it('keeps one copy of a background answer delivered again, and keeps other repeated output', () => {
    addChatNote('chat', { text: '[bg bg_9]\nSame answer.', format: 'markdown' })
    addChatNote('chat', { text: '[bg bg_9]\nSame answer.', format: 'markdown' })
    addChatNote('chat', { text: 'Same answer.', format: 'markdown' })
    addChatNote('chat', { text: 'Same answer.', format: 'markdown' })
    // The old header is bookkeeping: the answer shows once, without it.
    expect(chatNotes('chat').map(note => note.text)).toEqual(['Same answer.', 'Same answer.', 'Same answer.'])
  })

  it('adds a background completion once, but keeps repeated command output', () => {
    const empty = { items: [], running: false } as TranscriptState
    const once = addOutput(empty, { text: '[bg bg_1]\nDone.', format: 'markdown' })
    expect(addOutput(once, { text: '[bg bg_1]\nDone.', format: 'markdown' })).toBe(once)
    const help = addOutput(empty, { command: '/help', text: 'Same help.', format: 'markdown' })
    expect(addOutput(help, { command: '/help', text: 'Same help.', format: 'markdown' }).items).toHaveLength(2)
  })

  it('puts a note above the page when its anchor is older than every drawn row', () => {
    expect(withChatNotes(state(row('row-10'), row('row-12')), [note('note-5', 'row-4')]).items.map(i => i.key)).toEqual([
      'note-5',
      'row-10',
      'row-12'
    ])
  })

  it('never pins an old /bg answer after newer rows as the latest card', () => {
    const old = {
      key: 'note-old-bg',
      after: 'row-214789',
      text: 'Instaladas as 3…',
      format: 'markdown',
      job: 'bg_89d1d6'
    } as ChatNote
    expect(withChatNotes(state(row('row-215000'), row('row-215001')), [old]).items.map(i => i.key)).toEqual([
      'note-old-bg',
      'row-215000',
      'row-215001'
    ])
  })

  it('moves a running turn\'s boundary up when a note above it is removed (desktop#1325 review)', () => {
    const output = (key: string): TranscriptItem => ({ kind: 'output', key, text: key, format: 'plain' }) as TranscriptItem
    const running = { items: [output('note-a'), row('row-1'), row('row-2')], running: true, turnFrom: 2 } as TranscriptState
    const gone = withoutChatNote(running, 'note-a')
    expect(gone.items.map(i => i.key)).toEqual(['row-1', 'row-2'])
    expect(gone.turnFrom).toBe(1)
    // A note below the boundary leaves it be.
    const below = withoutChatNote({ items: [row('row-1'), output('note-b')], running: true, turnFrom: 1 } as TranscriptState, 'note-b')
    expect(below.items.map(i => i.key)).toEqual(['row-1'])
    expect(below.turnFrom).toBe(1)
    // A key that isn't drawn hands the state back as it was.
    expect(withoutChatNote(running, 'note-z')).toBe(running)
  })

  it('keeps the running turn boundary when a note is drawn above it', () => {
    const reply = { kind: 'assistant', key: 'row-2', text: 'old reply', streaming: false } as TranscriptItem
    const running = { items: [row('row-1'), reply], running: true, turnFrom: 2 } as TranscriptState
    const placed = withChatNotes(running, [note('note-old', 'row-0')])
    expect(placed.items.map(item => item.key)).toEqual(['note-old', 'row-1', 'row-2'])
    expect(placed.turnFrom).toBe(3)
    // The turn's reply delivered whole, without deltas, is still drawn after the old one.
    const done = applyEvent(placed, { type: 'message.complete', payload: { text: 'fresh reply' } })
    expect(done.items.map(item => (item.kind === 'assistant' ? item.text : item.key))).toEqual(['note-old', 'row-1', 'old reply', 'fresh reply'])
  })

  it('moves a provisional note beside its row when the page holding that row arrives', () => {
    const opened = withChatNotes(state(row('row-10'), row('row-12')), [note('note-page', 'row-4')])
    expect(opened.items.map(item => item.key)).toEqual(['note-page', 'row-10', 'row-12'])
    const next = reanchorChatNotes(prependOlder(opened, [row('row-1'), row('row-2'), row('row-4'), row('row-6')]))
    expect(next.items.map(item => item.key)).toEqual(['row-1', 'row-2', 'row-4', 'note-page', 'row-6', 'row-10', 'row-12'])
  })

  it('places a note by time between stored rows that have no row id', () => {
    const stored = fromHistory([
      { role: 'user', text: 'ten', timestamp: 100 },
      { role: 'assistant', text: 'eleven', timestamp: 200 }
    ])
    expect(fromHistory([{ role: 'user', text: 'ten', timestamp: 100 }])[0]!.key).toMatch(/^h-/)
    const placed = withChatNotes({ items: stored, running: false } as TranscriptState, [
      { key: 'note-between', at: 150_000, text: 'Between.', format: 'plain' }
    ])
    expect(placed.items.map(item => item.key)).toEqual([stored[0]!.key, 'note-between', stored[1]!.key])
  })

  it('keeps an old note before a reply still streaming when a page arrives', () => {
    const stored = (id: number, time: number) =>
      ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const opened = withChatNotes({ items: [stored(10, 100_000)], running: true } as TranscriptState, [
      { key: 'note-old', at: 80_000, text: 'Old.', format: 'plain' }
    ])
    expect(opened.items.map(item => item.key)).toEqual(['row-10', 'note-old'])
    const streaming = { kind: 'assistant', key: 'a-1', text: 'A', streaming: true } as TranscriptItem
    const paged = reanchorChatNotes(prependOlder({ ...opened, running: true, items: [...opened.items, streaming] }, [stored(9, 90_000)]))
    expect(paged.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-old', 'a-1'])
    const next = applyEvent(paged, { type: 'message.delta', payload: { text: 'B' } })
    const replies = next.items.filter(item => item.kind === 'assistant' && !item.key.startsWith('row-'))
    expect(replies).toHaveLength(1)
    expect((replies[0] as { text: string }).text).toBe('AB')
  })

  it('keeps an old note before a reply still streaming when stored rows carry no time', () => {
    const stored = (id: number): TranscriptItem => ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false })
    const opened = withChatNotes({ items: [stored(10)], running: true } as TranscriptState, [
      { key: 'note-old', at: 80_000, text: 'Old.', format: 'plain' }
    ])
    const streaming = { kind: 'assistant', key: 'a-1', text: 'A', streaming: true } as TranscriptItem
    const paged = reanchorChatNotes(prependOlder({ ...opened, running: true, items: [...opened.items, streaming] }, [stored(9)]))
    expect(paged.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-old', 'a-1'])
    const next = applyEvent(paged, { type: 'message.delta', payload: { text: 'B' } })
    const replies = next.items.filter(item => item.kind === 'assistant' && !item.key.startsWith('row-'))
    expect(replies).toHaveLength(1)
    expect((replies[0] as { text: string }).text).toBe('AB')
  })

  it('keeps an old note before reasoning still streaming when a page arrives', () => {
    const stored = (id: number, time: number) =>
      ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const opened = withChatNotes({ items: [stored(10, 100_000)], running: true } as TranscriptState, [
      { key: 'note-old', at: 80_000, text: 'Old.', format: 'plain' }
    ])
    const thinking = { kind: 'thinking', key: 't-1', text: 'A', streaming: true } as TranscriptItem
    const paged = reanchorChatNotes(prependOlder({ ...opened, running: true, items: [...opened.items, thinking] }, [stored(9, 90_000)]))
    expect(paged.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-old', 't-1'])
    const next = applyEvent(paged, { type: 'reasoning.delta', payload: { text: 'B' } })
    const thoughts = next.items.filter(item => item.kind === 'thinking')
    expect(thoughts).toHaveLength(1)
    expect((thoughts[0] as { text: string }).text).toBe('AB')
  })

  it('keeps an old note before both a streaming introduction and its reasoning', () => {
    const stored = (id: number, time: number) =>
      ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const opened = withChatNotes({ items: [stored(10, 100_000)], running: false } as TranscriptState, [
      { key: 'note-old', at: 80_000, text: 'Old.', format: 'plain' }
    ])
    let live = applyEvent(opened, { type: 'message.start' })
    live = applyEvent(live, { type: 'message.delta', payload: { text: 'Introdução' } })
    live = applyEvent(live, { type: 'reasoning.delta', payload: { text: 'A' } })
    const paged = reanchorChatNotes(prependOlder(live, [stored(9, 90_000)]))
    const noteAt = paged.items.findIndex(item => item.key === 'note-old')
    const introAt = paged.items.findIndex(item => item.kind === 'assistant' && item.text === 'Introdução')
    const reasoningAt = paged.items.findIndex(item => item.kind === 'thinking' && item.text === 'A')
    expect(noteAt).toBeGreaterThan(-1)
    expect(noteAt).toBeLessThan(introAt)
    expect(introAt).toBeLessThan(reasoningAt)
    const next = applyEvent(paged, { type: 'reasoning.delta', payload: { text: 'B' } })
    const thoughts = next.items.filter(item => item.kind === 'thinking')
    expect(thoughts).toHaveLength(1)
    expect((thoughts[0] as { text: string }).text).toBe('AB')
  })

  it('leaves a live output where it was when an older page arrives', () => {
    const stored = { kind: 'user', key: 'row-10', text: 'ten', at: 100 } as TranscriptItem
    const thinking = { kind: 'thinking', key: 't-live', text: 'thinking', streaming: true } as TranscriptItem
    const output = { kind: 'output', key: 'note-bg-live', text: 'Started in the background.', format: 'plain', at: 120 } as TranscriptItem
    const next = reanchorChatNotes(prependOlder({ items: [stored, thinking, output], running: true } as TranscriptState, [row('row-9')]))
    expect(next.items.map(item => item.key)).toEqual(['row-9', 'row-10', 't-live', 'note-bg-live'])
  })

  it('keeps a restored note before a reply still streaming in that millisecond', () => {
    const stored = { kind: 'assistant', key: 'row-10', text: 'ten', streaming: false, at: 100 } as TranscriptItem
    const opened = withChatNotes({ items: [stored], running: false } as TranscriptState, [
      { key: 'note-help', at: 110, text: 'Help.', format: 'plain' }
    ])
    expect(opened.items.map(item => item.key)).toEqual(['row-10', 'note-help'])
    const live = { kind: 'assistant', key: 'a-1', text: 'partial', streaming: true, at: 110 } as TranscriptItem
    const next = reanchorChatNotes(
      prependOlder({ ...opened, running: true, items: [...opened.items, live] }, [{ kind: 'user', key: 'row-9', text: 'nine', at: 90 } as TranscriptItem])
    )
    expect(next.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-help', 'a-1'])
  })

  it('keeps a time-placed note in its place when a page arrives for another note', () => {
    const said = (id: number, time: number) =>
      ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const opened = withChatNotes(
      { items: [said(10, 100), said(11, 200)], running: false } as TranscriptState,
      [
        { key: 'note-time', at: 110, text: 'A', format: 'plain' },
        { key: 'note-id', at: 120, after: 'row-10', text: 'B', format: 'plain' }
      ]
    )
    expect(opened.items.map(item => item.key)).toEqual(['row-10', 'note-time', 'note-id', 'row-11'])
    const next = reanchorChatNotes(prependOlder(opened, [said(9, 90)]))
    expect(next.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-time', 'note-id', 'row-11'])
  })

  it('moves notes sharing a seat into send order when their anchor row arrives', () => {
    const said = (id: number, time: number) =>
      ({ kind: 'assistant', key: `row-${id}`, text: `row-${id}`, streaming: false, at: time }) as TranscriptItem
    const opened = withChatNotes({ items: [said(11, 110), said(21, 210)], running: false } as TranscriptState, [
      { key: 'note-time', at: 105, text: 'A', format: 'plain' },
      { key: 'note-id', at: 120, after: 'row-10', text: 'B', format: 'plain' }
    ])
    const next = reanchorChatNotes(prependOlder(opened, [said(9, 90), said(10, 100)]))
    // A's time falls in the older page and B's row is there too: both go after row-10, in send order.
    expect(next.items.map(item => item.key)).toEqual(['row-9', 'row-10', 'note-time', 'note-id', 'row-11', 'row-21'])
  })

  it('reads a reasoning row id as its stored row', () => {
    const thinking = { kind: 'thinking', key: 'row-5-r', text: 'thinking', streaming: false } as TranscriptItem
    expect(withChatNotes(state(thinking, row('row-6')), [note('note-after-row-5', 'row-5')]).items.map(item => item.key)).toEqual([
      'row-5-r',
      'note-after-row-5',
      'row-6'
    ])
  })

  it('takes no comparable row id as an unknown place, not as the top', () => {
    const unnumbered = { kind: 'user', key: 'h-1', text: 'one' } as TranscriptItem
    expect(withChatNotes(state(unnumbered), [note('note-unknown', 'row-5')]).items.map(item => item.key)).toEqual(['h-1', 'note-unknown'])
  })

  it("doesn't let an unseated old note drag a placed one to the end", () => {
    const placed = withChatNotes(state(row('row-1'), row('row-2')), [note('note-legacy', undefined), note('note-placed', 'row-1')])
    expect(placed.items.map(item => item.key)).toEqual(['row-1', 'note-placed', 'row-2', 'note-legacy'])
  })

  it('keeps a long-chat notice above a note that goes to the top', () => {
    const notice = { kind: 'notice', key: 'long-chat', text: 'long', tone: 'info' } as TranscriptItem
    expect(withChatNotes(state(notice, row('row-10')), [note('note-6', 'row-4')]).items.map(i => i.key)).toEqual([
      'long-chat',
      'note-6',
      'row-10'
    ])
  })

  it('finds the row a note followed under the new id a compaction stored it under (desktop#934)', () => {
    const said = (id: number, kind: 'user' | 'assistant', text: string) => ({ kind, key: `row-${id}`, text }) as TranscriptItem
    const output = (key: string, text: string) => ({ kind: 'output', key, command: '/compress', text, format: 'plain' }) as TranscriptItem
    rememberChatNotes('chat', {
      items: [said(1, 'user', 'Q1'), said(2, 'assistant', 'A1'), said(3, 'user', 'Q2'), said(4, 'assistant', 'A2'), output('note-1', 'Compressed #1')]
    } as TranscriptState)
    // The summary and the kept tail under new ids, then two more turns: the note stays after A2.
    const after = withChatNotes(
      { items: [said(10, 'user', '[summary #1]'), said(11, 'user', 'Q2'), said(12, 'assistant', 'A2'), said(13, 'user', 'Q3'), said(14, 'assistant', 'A3')] } as TranscriptState,
      chatNotes('chat')
    )
    expect(after.items.map(item => item.key)).toEqual(['row-10', 'row-11', 'row-12', 'note-1', 'row-13', 'row-14'])
  })

  it('finds a row by its id order when its words are gone', () => {
    const text = (key: string, value: string): TranscriptItem => ({ kind: 'user', key, text: value }) as TranscriptItem
    const followed = { key: 'note-7', after: 'row-4', afterSays: 'user\tgone', text: 'n7', format: 'plain' } as ChatNote
    expect(withChatNotes(state(text('row-10', 'new'), text('row-12', 'new')), [followed]).items.map(i => i.key)).toEqual([
      'note-7',
      'row-10',
      'row-12'
    ])
  })

  it("doesn't draw a note twice", () => {
    const drawn = withChatNotes(state(row('row-1')), [note('n1', 'row-1')])
    expect(withChatNotes(drawn, [note('n1', 'row-1')])).toBe(drawn)
  })

  it('keeps the newest notes past the limit', () => {
    for (let i = 0; i < MAX_CHAT_NOTES + 3; i++) addChatNote('c', { text: `n${i}`, format: 'plain' })
    const kept = chatNotes('c')
    expect(kept).toHaveLength(MAX_CHAT_NOTES)
    expect(kept.at(-1)?.text).toBe(`n${MAX_CHAT_NOTES + 2}`)
    rememberChatNotes('d', state(row('row-1'), { kind: 'output', key: 'note-x', text: 'x', format: 'plain' }))
    expect(chatNotes('d')).toEqual([{ key: 'note-x', after: 'row-1', afterSays: 'user\trow-1', text: 'x', format: 'plain' }])
    expect(chatNotes('c')).toHaveLength(MAX_CHAT_NOTES - 1)
  })

  it("keeps the notes another chat window saved meanwhile", () => {
    rememberChatNotes('a', state(row('row-1'), { kind: 'output', key: 'note-a', text: 'a', format: 'plain' }))
    // Another window (a renderer of its own) saves a note for its chat.
    const shared = JSON.parse(localStorage.getItem('conduit.chatNotes.v1') ?? '[]') as unknown[]
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([...shared, ['b', [{ key: 'note-b', after: null, text: 'b', format: 'plain' }]]]))
    addChatNote('a', { text: 'late', format: 'plain' })
    expect(chatNotes('b').map(n => n.key)).toEqual(['note-b'])
    expect(chatNotes('a').map(n => n.text)).toEqual(['a', 'late'])
  })

  it('puts a note drawn after a message Hermes had not stored yet at the end, not above it', () => {
    const live = { kind: 'assistant', key: 'a-7', text: 'live reply' } as TranscriptItem
    rememberChatNotes('e', state(row('row-1'), live, { kind: 'output', key: 'note-e', text: 'e', format: 'plain' }))
    expect(chatNotes('e')).toEqual([{ key: 'note-e', text: 'e', format: 'plain' }])
    expect(withChatNotes(state(row('row-1'), row('row-2')), chatNotes('e')).items.map(i => i.key)).toEqual(['row-1', 'row-2', 'note-e'])
  })

  it('skips a kept note that is missing what it draws', () => {
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['f', [{ key: 'note-f' }, { key: 'note-g', text: 'g', format: 'plain' }]]]))
    expect(chatNotes('f').map(n => n.key)).toEqual(['note-g'])
    localStorage.setItem('conduit.chatNotes.v1', JSON.stringify([['h', [{ key: 'note-h', after: 7, text: 'h', format: 'plain' }]]]))
    expect(chatNotes('h')).toEqual([])
  })

  it("keeps a note for this launch when storage can't take it", () => {
    addChatNote('i', { text: 'first', format: 'plain' })
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      throw new Error('quota')
    }
    try {
      addChatNote('i', { text: 'second', format: 'plain' })
      expect(chatNotes('i').map(n => n.text)).toEqual(['first', 'second'])
    } finally {
      Storage.prototype.setItem = setItem
    }
  })
})
