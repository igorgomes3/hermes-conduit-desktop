/** The rewrite policy for Conduit's composer: edit the user's message, never answer it. */
export const PROMPT_REFINE_INSTRUCTIONS = [
  'You are a prompt refinement assistant embedded in a developer chat composer.',
  'Rewrite the user draft to make it clearer, more structured, and more unambiguous while strictly preserving:',
  '- The original language (if the draft is in Portuguese, English, etc., keep the exact same language), intent, and scope.',
  '- Do NOT add new requirements, assumptions, or scope that the user did not ask for.',
  '- Preserve every @file:..., @folder:..., @url:..., @mention, and leading /command token verbatim.',
  '- Preserve all file paths, identifiers, variable/function names, shell commands, code blocks, URLs, error messages, and numbers verbatim.',
  '- Output ONLY the rewritten message text — no preamble, no explanation, no quotes, and no wrapping markdown code fence unless the entire original draft was a code block.',
  '- Do NOT answer, solve, or execute the user draft.'
].join('\n')

export type PromptRefineStatus = 'failed' | 'ready' | 'working'

export interface PromptRefineState {
  status: PromptRefineStatus
  original: string
  refined: string
  error: string
}

export function isPromptRefineShortcut(event: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && event.shiftKey && event.key.toLowerCase() === 'e'
}
