import { describe, expect, it } from 'vitest'

import { PROMPT_REFINE_INSTRUCTIONS, isPromptRefineShortcut, promptRefineParams, promptRefineSession } from '../src/renderer/src/state/promptRefine'

describe('prompt refinement', () => {
  it('claims Ctrl/Cmd+Shift+E and nothing broader', () => {
    expect(isPromptRefineShortcut({ altKey: false, ctrlKey: true, key: 'E', metaKey: false, shiftKey: true })).toBe(true)
    expect(isPromptRefineShortcut({ altKey: false, ctrlKey: false, key: 'e', metaKey: true, shiftKey: true })).toBe(true)
    expect(isPromptRefineShortcut({ altKey: false, ctrlKey: true, key: 'e', metaKey: false, shiftKey: false })).toBe(false)
    expect(isPromptRefineShortcut({ altKey: true, ctrlKey: true, key: 'e', metaKey: false, shiftKey: true })).toBe(false)
  })

  it('tells the model to preserve chips, commands, paths and scope', () => {
    expect(PROMPT_REFINE_INSTRUCTIONS).toContain('@file:')
    expect(PROMPT_REFINE_INSTRUCTIONS).toContain('/command')
    expect(PROMPT_REFINE_INSTRUCTIONS).toContain('Do NOT answer')
  })

  it('builds the same one-shot request for every composer', () => {
    const params = promptRefineParams({ profile: 'hoshino', sessionId: 'live-1', draft: 'fix it', instructions: 'rewrite' })
    expect(params).toEqual({
      profile: 'hoshino',
      session_id: 'live-1',
      input: 'fix it',
      instructions: 'rewrite',
      temperature: 0.3,
      max_tokens: 1024
    })
    expect(promptRefineParams({ profile: 'default', sessionId: null, draft: 'x', instructions: 'y' })).toEqual({
      input: 'x',
      instructions: 'y',
      temperature: 0.3,
      max_tokens: 1024
    })
  })

  it('keeps a live session only for its own chat and profile', () => {
    const chat = { storedId: 'chat-a', liveId: 'live-a', profile: 'hoshino' }
    expect(promptRefineSession(chat, { id: 'chat-a', profile: 'hoshino' })).toBe('live-a')
    expect(promptRefineSession(chat, { id: 'chat-b', profile: 'hoshino' })).toBeUndefined()
    expect(promptRefineSession(chat, { id: 'chat-a', profile: 'other' })).toBeUndefined()
    expect(promptRefineSession({ storedId: null, liveId: null }, { id: null })).toBeUndefined()
  })

  it('takes a compacted ancestor as the chat useChat opened', () => {
    const compacted = { storedId: 'resolved-id', requestedId: 'ancestor-id', liveId: 'live-b', profile: 'hoshino' }
    expect(promptRefineSession(compacted, { id: 'ancestor-id', profile: 'hoshino' })).toBe('live-b')
    expect(promptRefineSession(compacted, { id: 'resolved-id', profile: 'hoshino' })).toBe('live-b')
    expect(promptRefineSession(compacted, { id: 'other-id', profile: 'hoshino' })).toBeUndefined()
  })
})
