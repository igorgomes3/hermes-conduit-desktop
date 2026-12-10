import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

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

const summaries = {
  summary: () => null,
  lookingBack: () => false,
  explain: () => undefined
}

describe('a jumped-to step is findable in the drawn window', () => {
  it('carries every step key on its run, and on a lone step', async () => {
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { StepRun, LoneStep } = (await import(/* @vite-ignore */ path)) as { StepRun: unknown; LoneStep: unknown }
    const step = (key: string) => ({ kind: 'tool', key, toolId: key, name: 'run', status: 'done', at: 0 })
    const run = createElement(StepRun as never, {
      row: { type: 'steps', id: 'k1', items: [step('k1'), step('k2')], trailing: true },
      live: false,
      expandTools: true,
      summaries,
      children: null
    } as never)
    expect(renderToStaticMarkup(run)).toContain('data-step-keys="k1 k2"')

    const lone = createElement(LoneStep as never, { step: step('lone'), live: false, summaries, children: null } as never)
    expect(renderToStaticMarkup(lone)).toContain('data-key="lone"')
  })
})

describe('a running run of steps (issue 1114)', () => {
  it('opens while it runs, unless Open tool cards is When I open them', async () => {
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { StepRun } = (await import(/* @vite-ignore */ path)) as { StepRun: unknown }
    const step = (key: string) => ({ kind: 'tool', key, toolId: key, name: 'run', status: 'running', at: 0 })
    const draw = (openWhileRunning: boolean, expandTools = false) =>
      renderToStaticMarkup(
        createElement(StepRun as never, {
          row: { type: 'steps', id: 'k1', items: [step('k1'), step('k2')], trailing: true },
          live: true,
          expandTools,
          openWhileRunning,
          summaries,
          children: createElement('span', { className: 'drawn-child' })
        } as never)
      )
    expect(draw(true)).toContain('class="step-run open"')
    expect(draw(true)).toContain('drawn-child')
    const folded = draw(false)
    expect(folded).toContain('class="step-run"')
    expect(folded).toContain('aria-expanded="false"')
    expect(folded).not.toContain('drawn-child')
    expect(folded).toContain('2 steps')
    expect(draw(false, true)).toContain('class="step-run open"')
  })
})

describe('a run or card folded by hand (foldChoices)', () => {
  beforeEach(async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
  })

  it('stays folded when its chat opens again, and only in that chat', async () => {
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { StepRun } = (await import(/* @vite-ignore */ path)) as { StepRun: unknown }
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
    const step = (key: string) => ({ kind: 'tool', key, toolId: key, name: 'run', status: 'running', at: 0 })
    const draw = (chat: string | undefined) =>
      renderToStaticMarkup(
        createElement(
          folds.FoldChat.Provider,
          { value: chat },
          createElement(StepRun as never, {
            row: { type: 'steps', id: 'row-3', items: [step('row-3'), step('row-4')], trailing: true },
            live: true,
            expandTools: false,
            openWhileRunning: true,
            summaries,
            children: null
          } as never)
        )
      )
    const a = folds.foldChatKey('default', 'chat-a')
    expect(draw(a)).toContain('class="step-run open"')
    folds.rememberFold(a, 'steps:row-3', false)
    expect(draw(a)).toContain('class="step-run"')
    expect(draw(folds.foldChatKey('default', 'chat-b'))).toContain('class="step-run open"')
    expect(draw(folds.foldChatKey('other', 'chat-a'))).toContain('class="step-run open"')
    expect(draw(undefined)).toContain('class="step-run open"')
    expect(folds.foldChatKey('default', undefined)).toBeUndefined()
  })

  it("keeps a card's toggle only once it differs from Settings or the reader picked", async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
    const chat = folds.foldChatKey('default', 'chat-a')
    folds.noteFoldToggle(chat, 'row-1', true, true)
    expect(folds.foldChoice(chat, 'row-1')).toBeUndefined()
    folds.noteFoldToggle(chat, 'row-1', false, true)
    expect(folds.foldChoice(chat, 'row-1')).toBe(false)
    folds.noteFoldToggle(chat, 'row-1', true, true)
    expect(folds.foldChoice(chat, 'row-1')).toBe(true)
  })

  it("finds a live run's pick under its history row key, by its tool call's id", async () => {
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { StepRun } = (await import(/* @vite-ignore */ path)) as { StepRun: unknown }
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
    const step = (key: string, toolId: string) => ({ kind: 'tool', key, toolId, name: 'run', status: 'running', at: 0 })
    const chat = folds.foldChatKey('default', 'chat-a')
    const draw = (rowId: string, ids: [string, string]) =>
      renderToStaticMarkup(
        createElement(
          folds.FoldChat.Provider,
          { value: chat },
          createElement(StepRun as never, {
            row: { type: 'steps', id: rowId, items: [step(rowId, ids[0]), step(`${rowId}-2`, ids[1])], trailing: true },
            live: true,
            expandTools: false,
            openWhileRunning: true,
            summaries,
            children: null
          } as never)
        )
      )
    // Folded live, under the stream's key.
    folds.rememberFold(chat, folds.runFoldKeys('tool-live-1', [step('tool-live-1', 'call_abcdef123456') as never]), false)
    // The chat opened again draws the run from history, under another key.
    expect(draw('row-7', ['call_abcdef123456', 'call_zyxwvu654321'])).toContain('class="step-run"')
    // A numbered id repeats across turns, so it never carries a pick.
    folds.rememberFold(chat, folds.runFoldKeys('tool-live-2', [step('tool-live-2', 'functions.run:0') as never]), false)
    expect(draw('row-9', ['functions.run:0', 'functions.run:1'])).toContain('class="step-run open"')
  })

  it('a chat read again stays among those kept', async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
    folds.rememberFold('first', 'k', false)
    for (let i = 0; i < folds.FOLD_CHAT_LIMIT - 1; i++) folds.rememberFold(`chat-${i}`, 'k', false)
    expect(folds.foldChoice('first', 'k')).toBe(false)
    folds.rememberFold('newest', 'k', false)
    expect(folds.foldChoice('first', 'k')).toBe(false)
    expect(folds.foldChoice('chat-0', 'k')).toBeUndefined()
  })

  it("finds a thought by its words, and a card by its call's id alone", async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    const chat = folds.foldChatKey('default', 'chat-a')
    // Opened live as t-3; history reads it back as row-41-r, its words trimmed.
    folds.noteFoldToggle(chat, folds.thoughtFoldKeys('t-3', 'Check the config first.\n'), true, false)
    expect(folds.foldChoice(chat, folds.thoughtFoldKeys('row-41-r', 'Check the config first.'))).toBe(true)
    expect(folds.foldChoice(chat, folds.thoughtFoldKeys('row-42-r', 'Something else.'))).toBeUndefined()
    // After /undo a new card can take an old card's row key: a card with its own call id never reads it.
    folds.rememberFold(chat, folds.foldKeys('row-7', 'functions.run:0'), false)
    expect(folds.foldChoice(chat, folds.foldKeys('row-7', 'call_newcall123456'))).toBeUndefined()
    expect(folds.foldKeys('row-7', 'call_newcall123456')).toEqual(['call:call_newcall123456'])
  })

  it('keeps only the most recent chats', async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
    folds.rememberFold('first', 'k', false)
    for (let i = 0; i < folds.FOLD_CHAT_LIMIT; i++) folds.rememberFold(`chat-${i}`, 'k', false)
    expect(folds.foldChoice('first', 'k')).toBeUndefined()
    expect(folds.foldChoice(`chat-${folds.FOLD_CHAT_LIMIT - 1}`, 'k')).toBe(false)
  })
})
