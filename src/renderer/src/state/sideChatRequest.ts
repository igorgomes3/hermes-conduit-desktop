/**
 * A call's request that waits for its reply, as far as its turn count goes: the finished-turn count of the chat it
 * was dispatched against, and whether that turn has started.
 */
export interface WaitingRequest {
  from: number
  started: boolean
}

/**
 * Issue 1501: on a long chat, a call drew the home chat's `running` / `turnsDone` while that chat's call was still
 * deciding whether its requests run in a side chat (`requestChatId: null`). A delegation arriving in that window is
 * dispatched with the home chat's count, while the send itself waits for the decision and the reply is matched
 * against the chat it went into; once the side chat is decided its own count (0) read as a finished turn, and the
 * model was told there was no reply.
 *
 * `drawn` is the chat the call was last drawn with. Called on every `requestChatId` change, this notices a request
 * that is still waiting for its reply when the chat is decided, and re-bases its count to the chat it went into.
 * It leaves the queue, the send and the props alone.
 *
 * `before === null` keeps a mode switch, where the chat may go to `null` from a chat, from moving an in-flight
 * request's baseline; `started` keeps a request the earlier chat already began answering untouched, since its
 * `from` now belongs to that turn. A prop a call omits counts as `null`, the undecided side chat.
 */
export function rebaseSideChatRequest(
  drawn: { current: string | null | undefined },
  requestChatId: string | null | undefined,
  request: WaitingRequest | null,
  turnsDone: number
): void {
  const before = drawn.current ?? null
  const after = requestChatId ?? null
  drawn.current = after
  if (before === null && after !== null && request && !request.started) request.from = turnsDone
}

/**
 * The switch as the reply effects see it (issue 1501): when the side chat is decided, `ChatCall` draws it in one
 * commit (`setSide`) while the side chat's id only lands once the request's send resolves, so at that commit
 * `requestChatId` is still `null` and the effect that watches it does not run — but `turnsDone` is already the side
 * chat's own count, which starts at 0. A finished turn only ever raises a chat's count, so a count below a waiting
 * request's baseline cannot be that request's turn: it is the freshly decided side chat's. Re-bases `from` to it and
 * says so, so the reply effect keeps waiting for the real turn instead of telling `NO_REPLY`.
 *
 * The request's own turn is never moved: `started` requests and counts at or above the baseline are left alone.
 */
export function rebaseRequestCount(request: WaitingRequest, turnsDone: number): boolean {
  if (request.started || turnsDone >= request.from) return false
  request.from = turnsDone
  return true
}
