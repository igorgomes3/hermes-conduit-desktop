// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

let PromptRefineCard: ComponentType<Record<string, unknown>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const component = '../src/renderer/src/components/PromptRefineCard.tsx'
  ;({ PromptRefineCard } = await import(/* @vite-ignore */ component))
})

afterEach(() => {
  document.body.innerHTML = ''
})

it('takes Escape only from the card or its composer, and stops it there', async () => {
  const onDiscard = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    root.render(
      createElement(PromptRefineCard, {
        state: { status: 'ready', original: 'original', refined: 'refined', error: '' },
        onDiscard,
        onTryAgain: vi.fn(),
        onAdopt: vi.fn()
      })
    )
  )

  const outside = document.body.appendChild(document.createElement('button'))
  outside.textContent = 'Elsewhere'
  outside.focus()
  const elsewhere = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  window.dispatchEvent(elsewhere)
  expect(onDiscard).not.toHaveBeenCalled()
  expect(elsewhere.defaultPrevented).toBe(false)

  const composer = document.body.appendChild(document.createElement('div'))
  composer.className = 'composer'
  const box = composer.appendChild(document.createElement('textarea'))
  box.setAttribute('aria-label', 'Draft')
  box.focus()
  let heardAfter = false
  const after = () => {
    heardAfter = true
  }
  window.addEventListener('keydown', after, true)
  const inside = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  window.dispatchEvent(inside)
  window.removeEventListener('keydown', after, true)
  expect(onDiscard).toHaveBeenCalledTimes(1)
  expect(inside.defaultPrevented).toBe(true)
  expect(heardAfter).toBe(false)

  await act(async () => root.unmount())
})
