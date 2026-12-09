import { expect, it, vi } from 'vitest'
import { reportGptLiveAdmission, GPT_LIVE_UNCONFIRMED } from '../src/renderer/src/state/gptLive'

it('never tells the caller a refused send reached Hermes', async () => {
  const announce = vi.fn()
  const fail = vi.fn()
  await reportGptLiveAdmission(async () => false, () => true, announce, fail)
  expect(announce).not.toHaveBeenCalled()
  expect(fail).toHaveBeenCalledOnce()
})

it('waits for confirmation before announcing a send and ignores stale receipts', async () => {
  const announce = vi.fn()
  const fail = vi.fn()
  let resolve!: (value: boolean) => void
  let current = true
  const send = () => new Promise<boolean>(done => { resolve = done })
  const first = reportGptLiveAdmission(send, () => current, announce, fail)
  expect(announce).not.toHaveBeenCalled()
  resolve(true)
  await first
  expect(announce).toHaveBeenCalledOnce()
  const second = reportGptLiveAdmission(send, () => current, announce, fail)
  current = false
  resolve(true)
  await second
  expect(announce).toHaveBeenCalledOnce()
  expect(fail).not.toHaveBeenCalled()
})

it('reports an unobserved turn without claiming it finished or asking for a replay', () => {
  expect(GPT_LIVE_UNCONFIRMED).toMatch(/could not confirm/i)
  expect(GPT_LIVE_UNCONFIRMED).not.toMatch(/finished|try again/i)
})
