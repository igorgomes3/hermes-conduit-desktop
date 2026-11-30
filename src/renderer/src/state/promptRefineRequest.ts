import { gateway } from '../gateway'
import { promptRefineParams, type PromptRefineRequest } from './promptRefine'

/**
 * The composer's one-shot refinement: the same call from the main window and
 * a chat window, with the chat's profile and live session. A prompt is never
 * a turn of the chat: nothing is sent to its transcript.
 */
export async function requestPromptRefinement(request: PromptRefineRequest): Promise<string> {
  const result = (await gateway.rpc('llm.oneshot', promptRefineParams(request))) as { text?: string }
  return (result?.text ?? '').trim()
}
