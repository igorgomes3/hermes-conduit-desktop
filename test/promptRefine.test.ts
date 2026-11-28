import { describe, expect, it } from 'vitest'

import { PROMPT_REFINE_INSTRUCTIONS, isPromptRefineShortcut } from '../src/renderer/src/state/promptRefine'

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
})
