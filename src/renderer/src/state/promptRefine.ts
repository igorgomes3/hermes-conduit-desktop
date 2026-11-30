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

/** The chat state the one-shot call reads its live session from (useChat's OpenChat). */
export interface PromptRefineChat {
  storedId: string | null
  /** The stored id the chat was opened from, when useChat resolved a compacted ancestor to a newer one. */
  requestedId?: string | null
  liveId: string | null
  /** The profile the live session was opened in; the pick's profile can be one render ahead. */
  profile?: string
}

/**
 * The live session to send with a refinement, only while it is the target
 * chat's and its owner profile's: after a chat or profile pick useChat may
 * still hold the last chat's live id for a render, and sending it would ask
 * the wrong conversation. A compacted ancestor opens as a newer stored id,
 * so the id useChat was asked for counts as the target too.
 */
export function promptRefineSession(chat: PromptRefineChat, target: { id: string | null; profile?: string }): string | undefined {
  const openedId = chat.requestedId ?? chat.storedId
  const sameChat = openedId === target.id || chat.storedId === target.id
  const sameProfile = (chat.profile ?? 'default') === (target.profile ?? 'default')
  return sameChat && sameProfile ? chat.liveId ?? undefined : undefined
}

/** What the composer's one-shot refinement needs of its chat. */
export interface PromptRefineRequest {
  profile?: string
  /** The chat's live session, so the model sees the same conversation. */
  sessionId?: string | null
  draft: string
  instructions: string
}

/**
 * The body of the one-shot refinement call, shared by the main window and a
 * chat window so both ask Hermes the same way: the chat's profile and live
 * session, its draft, and the policy that only rewrites it.
 */
export function promptRefineParams(request: PromptRefineRequest): Record<string, unknown> {
  return {
    ...(request.profile && request.profile !== 'default' ? { profile: request.profile } : {}),
    ...(request.sessionId ? { session_id: request.sessionId } : {}),
    input: request.draft,
    instructions: request.instructions,
    temperature: 0.3,
    max_tokens: 1024
  }
}
