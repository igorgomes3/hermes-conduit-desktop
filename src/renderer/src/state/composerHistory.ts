/**
 * Up and Down in the message box recall what was sent from it, as a shell's history does
 * (desktop#1403). The box has text most of the time, so Up recalls when the caret is at the
 * very start (an empty box included): on a longer draft, Up first walks the caret up its lines
 * as it always has, and recalls only once it is at the start. Down, from the end of a recalled
 * message to the next newer one and last back to the draft that was being typed. Once a walk is on, Down
 * also takes the caret at the start, where Up leaves it, so Up then Down goes back and forth.
 *
 * Everything the user sends as words is noted: typed messages, a suggested reply, a voice message's transcript
 * (not the "[Voice message ...]" wrapper, which they never typed). A voice message with no transcript, files and
 * replies' quotes have no words to recall. A New Chat's history follows the chat to its id (carryHistory), and a
 * send that did not go is dropped again (forgetSent), as its words are back in the box. A host that signs out takes
 * its history with it, and one whose address changes keeps it under the new address (dropHost, moveHost), as drafts do.
 */
const LIMIT = 50

interface Browse {
  /** Index into the sent list that is on screen; the list's length is the draft itself. */
  at: number
  /** What was typed before the first Up. */
  draft: string
  /** The text this step put in the box: an edit since then ends the walk. */
  shown: string
}

const sent = new Map<string, string[]>()
const browsing = new Map<string, Browse>()

/** Notes a message that went from the chat's box (words only; files and replies are not recalled). */
export function noteSent(key: string, text: string): boolean {
  browsing.delete(key)
  if (!text.trim()) return false
  const list = sent.get(key) ?? []
  if (list[list.length - 1] === text) return false
  list.push(text)
  if (list.length > LIMIT) list.shift()
  sent.set(key, list)
  return true
}

/** Takes back the newest note when it is these words: the send did not go and the words are in the box again. */
export function forgetSent(key: string, text: string): void {
  const list = sent.get(key)
  if (list?.[list.length - 1] !== text) return
  browsing.delete(key)
  list.pop()
  if (!list.length) sent.delete(key)
}

/** A New Chat got its id (or its profile): what was sent from its box now belongs to the chat's own key. */
export function carryHistory(from: string, to: string): void {
  if (from === to) return
  browsing.delete(from)
  browsing.delete(to)
  const moved = sent.get(from)
  sent.delete(from)
  if (!moved?.length) return
  const merged = [...(sent.get(to) ?? []), ...moved].filter((text, at, all) => text !== all[at - 1])
  sent.set(to, merged.slice(-LIMIT))
}

/** A host signed out: what was sent there goes, and any walk on its box. */
export function dropHost(host: string): void {
  const prefix = `${host}\u0000`
  for (const key of [...sent.keys()]) if (key.startsWith(prefix)) sent.delete(key)
  for (const key of [...browsing.keys()]) if (key.startsWith(prefix)) browsing.delete(key)
}

/** Edit Connection moved a host to a new address: what was sent there is recalled there, as the drafts are. */
export function moveHost(from: string, to: string): void {
  if (from === to) return
  const prefix = `${from}\u0000`
  for (const [key, list] of [...sent]) {
    if (!key.startsWith(prefix)) continue
    sent.delete(key)
    const next = `${to}\u0000${key.slice(prefix.length)}`
    const merged = [...(sent.get(next) ?? []), ...list].filter((text, at, all) => text !== all[at - 1])
    sent.set(next, merged.slice(-LIMIT))
  }
  // A walk belonged to the old address's box: neither it nor an older one under the new address carries on.
  for (const key of [...browsing.keys()]) if (key.startsWith(prefix) || key.startsWith(`${to}\u0000`)) browsing.delete(key)
}

/** The box's next text for an Up (-1) or Down (1) press, or null to leave the key to the field. */
export function recallStep(key: string, text: string, step: -1 | 1, caret: { start: number; end: number }): string | null {
  const list = sent.get(key)
  if (!list?.length) return null
  const walk = browsing.get(key)
  const walking = walk && walk.shown === text ? walk : undefined
  if (step === -1) {
    if (caret.start !== 0 || caret.end !== 0) return null
    const from = walking ? walking.at : list.length
    if (from === 0) return null
    const next = list[from - 1]!
    browsing.set(key, { at: from - 1, draft: walking ? walking.draft : text, shown: next })
    return next
  }
  if (!walking) return null
  const at = caret.start === caret.end ? caret.start : -1
  if (at !== 0 && at !== text.length) return null
  const next = walking.at + 1 >= list.length ? walking.draft : list[walking.at + 1]!
  if (walking.at + 1 >= list.length) browsing.delete(key)
  else browsing.set(key, { ...walking, at: walking.at + 1, shown: next })
  return next
}

/** For tests. */
export function clearComposerHistory(): void {
  sent.clear()
  browsing.clear()
}
