import { describe, expect, it, vi } from 'vitest'
import { GatewayError } from '../src/renderer/src/gateway'
import { refusesUnknownParam } from '../src/renderer/src/state/unknownParam'
import { sessionCreate } from '../src/renderer/src/state/useChat'

describe('a param an older Hermes doesn’t know (desktop#1350)', () => {
  it('is told apart from other refusals by the key and the refusal’s kind', () => {
    expect(refusesUnknownParam(new GatewayError('invalid params: unknown field refresh', 4001, 'invalid_params'), 'refresh')).toBe(true)
    expect(refusesUnknownParam(new GatewayError('invalid_params', 4001, 'invalid_params', 'unknown field cwd_explicit'), 'cwd_explicit')).toBe(true)
    expect(refusesUnknownParam(new GatewayError('invalid params: refresh', 4000), 'cwd_explicit')).toBe(false)
    expect(refusesUnknownParam(new GatewayError('cwd_explicit busy', 4090), 'cwd_explicit')).toBe(false)
    expect(refusesUnknownParam(new Error('invalid params: cwd_explicit: Extra inputs are not permitted'), 'cwd_explicit')).toBe(true)
    expect(refusesUnknownParam(new Error('refresh'), 'refresh')).toBe(false)
  })

  it('makes session.create send once more without cwd_explicit, and only for that refusal', async () => {
    const rpc = vi.fn(async (_method: string, params: Record<string, unknown>) => {
      if (params.cwd_explicit) throw new GatewayError('invalid params for session.create: cwd_explicit: Extra inputs are not permitted', 4000)
      return { session_id: 's1' }
    })
    await expect(sessionCreate(rpc, { cwd: '/w', cwd_explicit: true })).resolves.toEqual({ session_id: 's1' })
    expect(rpc.mock.calls.map(call => call[1])).toEqual([{ cwd: '/w', cwd_explicit: true }, { cwd: '/w' }])

    const refused = vi.fn(async () => Promise.reject(new GatewayError('invalid params for session.create: cwd: not a dir', 4000)))
    await expect(sessionCreate(refused, { cwd: '/w', cwd_explicit: true })).rejects.toThrow('not a dir')
    expect(refused).toHaveBeenCalledOnce()
  })
})
