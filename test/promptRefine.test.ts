import { describe, expect, it } from 'vitest'

import { PROMPT_REFINE_INSTRUCTIONS, isPromptRefineShortcut, promptRefineParams } from '../src/renderer/src/state/promptRefine'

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
})
