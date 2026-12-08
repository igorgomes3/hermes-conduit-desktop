import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clockText, runStart, span, turnStart } from '../src/renderer/src/state/runs'
import { applyEvent, emptyTranscript, type TranscriptItem } from '../src/renderer/src/state/transcript'

beforeAll(() => {
  const store = new Map<string, string>()
  Object.assign(globalThis, {
    window: Object.assign(globalThis.window ?? {}, {
      conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) }),
      addEventListener() {},
      removeEventListener() {}
    }),
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
})

afterEach(() => vi.useRealTimers())

const summaries = { summary: () => null, lookingBack: () => false, explain: () => undefined }

/** Live elapsed time on running steps (issue 1456): a long step counts up instead of sitting still. */
describe('a thought is timed from its first token until it settles', () => {
  it('stamps the start, then keeps how long it took', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    let state = applyEvent(emptyTranscript, { type: 'message.start' })
    expect(state.turnAt).toBe(10_000)
    vi.setSystemTime(12_000)
    state = applyEvent(state, { type: 'reasoning.delta', payload: { text: 'let me see' } })
    vi.setSystemTime(40_000)
    state = applyEvent(state, { type: 'reasoning.delta', payload: { text: ', more' } })
    expect(state.items.at(-1)).toMatchObject({ kind: 'thinking', streaming: true, at: 12_000 })
    vi.setSystemTime(42_500)
    state = applyEvent(state, { type: 'tool.start', payload: { tool_id: 'a', name: 'terminal' } })
    expect(state.items.at(-2)).toMatchObject({ kind: 'thinking', streaming: false, at: 12_000, durationS: 30.5 })
    expect(state.items.at(-1)).toMatchObject({ kind: 'tool', status: 'running', at: 42_500 })
    state = applyEvent(state, { type: 'message.complete', payload: {} })
    expect(state.turnAt).toBeUndefined()
  })
})

describe('what the counts start from', () => {
  const tool = (key: string, at?: number, durationS?: number): TranscriptItem => ({ kind: 'tool', key, toolId: key, name: 'terminal', status: 'done', at, durationS })
  const thought = (key: string, at?: number, durationS?: number): TranscriptItem => ({ kind: 'thinking', key, text: 'hmm', streaming: false, at, durationS })
  const user = (key: string, at?: number, steer?: true): TranscriptItem => ({ kind: 'user', key, text: 'hi', at, ...(steer ? { steer } : {}) })

  it("a run's time covers its thoughts, and a live run counts from its first timed step", () => {
    const steps = [thought('t', 1000, 120), tool('a', 121_000, 4)] as never[]
    expect(span(steps)).toBe(124)
    expect(runStart(steps)).toBe(1000)
    expect(runStart([thought('h'), tool('b', 7000)] as never[])).toBe(7000)
    expect(runStart([thought('h')] as never[])).toBeNull()
  })
  it('the turn counts from the message that started it, never a steer', () => {
    expect(turnStart([user('u1', 1000), tool('a', 2000), user('u2', 3000, true)])).toBe(1000)
    expect(turnStart([user('u1', 1000), user('u2', 5000)])).toBe(5000)
    expect(turnStart([tool('a', 2000)])).toBeNull()
    expect(turnStart([user('u1')])).toBeNull()
  })
  it('the status line reads as a clock', () => {
    expect(clockText(0)).toBe('0:00')
    expect(clockText(7.9)).toBe('0:07')
    expect(clockText(65)).toBe('1:05')
    expect(clockText(3723)).toBe('1:02:03')
    expect(clockText(-4)).toBe('0:00')
  })
})

describe('what is drawn while a step runs', () => {
  it('a running run shows its time so far, a settled one its span', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { StepRun } = (await import(/* @vite-ignore */ path)) as { StepRun: unknown }
    const step = (key: string, status: string, at: number, durationS?: number) => ({ kind: 'tool', key, toolId: key, name: 'run', status, at, durationS })
    const draw = (live: boolean, items: unknown[]) =>
      renderToStaticMarkup(createElement(StepRun as never, { row: { type: 'steps', id: 'k1', items, trailing: true }, live, expandTools: false, summaries, children: null } as never))
    const running = draw(true, [step('k1', 'done', 10_000, 3), step('k2', 'running', 20_000)])
    expect(running).toMatch(/2 steps<span role="timer" aria-live="off"> · (<!-- -->)?1\s?m,? 30\s?s<\/span>/)
    const settled = draw(false, [step('k1', 'done', 10_000, 3), step('k2', 'done', 20_000, 5)])
    expect(settled).toMatch(/2 steps · 15\s?s/)
    expect(settled).not.toContain('role="timer"')
    // No step carries a time (a chat opened mid-turn on an older host): the count alone, as before.
    expect(draw(true, [{ kind: 'thinking', key: 'h1', text: 'a', streaming: false }, { kind: 'thinking', key: 'h2', text: 'b', streaming: true }])).not.toContain('role="timer"')
  })

  it('the count is a timer the live region never reads out, and under a second it says nothing', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    const path = '../src/renderer/src/components/Elapsed.tsx'
    const { Elapsed } = (await import(/* @vite-ignore */ path)) as { Elapsed: unknown }
    const draw = (props: object) => renderToStaticMarkup(createElement(Elapsed as never, props as never))
    expect(draw({ since: 88_000 })).toMatch(/<span class="time elapsed" role="timer" aria-live="off">12\s?s<\/span>/)
    expect(draw({ since: 99_600 })).toBe('')
    expect(draw({ since: 35_000, face: 'clock' })).toContain('>1:05<')
    // The host's clock ahead of this one: zero, never a negative time.
    expect(draw({ since: 130_000, face: 'clock' })).toContain('>0:00<')
  })
})
