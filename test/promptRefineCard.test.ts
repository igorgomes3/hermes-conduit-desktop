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

it('takes Escape only from the card itself, and stops it there', async () => {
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

  // A second composer, as the Chat pane kept mounted behind a room: its Escape isn't the card's.
  const room = document.body.appendChild(document.createElement('div'))
  room.className = 'composer'
  const roomBox = room.appendChild(document.createElement('textarea'))
  roomBox.setAttribute('aria-label', 'Room message')
  roomBox.focus()
  const elsewhere = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  roomBox.dispatchEvent(elsewhere)
  expect(onDiscard).not.toHaveBeenCalled()

  // The card's own button: its Escape discards, is consumed, and never reaches the window.
  const discard = host.querySelector('button')
  expect(discard).not.toBeNull()
  discard!.textContent = 'Discard'
  discard!.focus()
  let heardAfter = false
  const after = () => {
    heardAfter = true
  }
  window.addEventListener('keydown', after)
  const inside = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  discard!.dispatchEvent(inside)
  window.removeEventListener('keydown', after)
  expect(onDiscard).toHaveBeenCalledTimes(1)
  expect(inside.defaultPrevented).toBe(true)
  expect(heardAfter).toBe(false)

  await act(async () => root.unmount())
})
