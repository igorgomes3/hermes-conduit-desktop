// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as folds from '../src/renderer/src/state/foldChoices'

// A run's fold kept for its chat (foldChoices): a jump's open isn't kept, and a pick moves to the
// call's key as a call joins a run that began with thoughts.

const transcriptPath = '../src/renderer/src/components/Transcript.tsx'
type Module = { StepRun: Parameters<typeof createElement>[0]; revealMessage: (el: HTMLElement, key: string) => void }
let mod: Module

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  Element.prototype.scrollIntoView ??= () => {}
  mod ??= (await import(/* @vite-ignore */ transcriptPath)) as Module
  folds.forgetFolds()
})

let root: Root | null = null
let container: HTMLDivElement
afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

const summaries = { summary: () => null, lookingBack: () => false, explain: () => undefined }
const chat = folds.foldChatKey('default', 'chat-a')
const thought = { kind: 'thinking', key: 't-1', text: 'Look first.', streaming: false }
const call = { kind: 'tool', key: 't-2', toolId: 'call_abcdef123456', name: 'run', status: 'running', at: 0 }
const other = { kind: 'thinking', key: 't-0', text: 'Hm.', streaming: false }

function draw(items: unknown[], openWhileRunning: boolean) {
  const element = createElement(
    folds.FoldChat.Provider,
    { value: chat },
    createElement(mod.StepRun as never, {
      row: { type: 'steps', id: 't-0', items, trailing: true },
      live: true,
      expandTools: false,
      openWhileRunning,
      summaries,
      children: createElement('span', { className: 'step' })
    } as never)
  )
  if (!root) {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  act(() => root!.render(element))
}

const head = () => container.querySelector<HTMLButtonElement>('.step-run-head')!
const isOpen = () => container.querySelector('.step-run')!.classList.contains('open')

describe('a run folded by hand (foldChoices)', () => {
  it("moves the reader's pick to the call's key as a call joins", () => {
    draw([other, thought], true)
    expect(isOpen()).toBe(true)
    act(() => head().click())
    expect(isOpen()).toBe(false)
    expect(folds.foldChoice(chat, ['steps:t-0'])).toBe(false)
    draw([other, thought, call], true)
    expect(isOpen()).toBe(false)
    expect(folds.foldChoice(chat, ['steps:call:call_abcdef123456'])).toBe(false)
  })

  it("doesn't keep a jump's open, before or after a call joins", () => {
    draw([other, thought], false)
    expect(isOpen()).toBe(false)
    act(() => mod.revealMessage(container, 't-0'))
    expect(isOpen()).toBe(true)
    expect(folds.foldChoice(chat, ['steps:t-0'])).toBeUndefined()
    draw([other, thought, call], false)
    expect(folds.foldChoice(chat, ['steps:call:call_abcdef123456'])).toBeUndefined()
  })
})

describe('a thought opened as it streamed', () => {
  it('is found by its finished words', () => {
    const live = folds.thoughtFoldKeys('t-5', 'Check the')
    folds.noteFoldToggle(chat, live, true, false)
    // Drawn again finished: read under its row key, kept under its final words too.
    expect(folds.foldChoice(chat, folds.thoughtFoldKeys('t-5', 'Check the config first.'))).toBe(true)
    expect(folds.foldChoice(chat, folds.thoughtFoldKeys('row-41-r', 'Check the config first.'))).toBe(true)
  })
})
