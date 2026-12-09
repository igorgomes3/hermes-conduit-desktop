/**
 * Whose phrases the one wake listener is hearing (issue #1480). Every window
 * that runs the Shell asks for its own host's phrases, so the main process
 * listens for all of them at once and gives a heard phrase back to the window
 * that asked for it, with that window's own index. Where two windows asked for
 * the same phrase, the focused one wakes; otherwise the one that asked first.
 * Kept free of Electron so which window a phrase belongs to is tested alone.
 */

/** A page as this needs it: a window's webContents, or a stand-in in a test. */
export interface WakeWantPage {
  readonly id: number
  isDestroyed(): boolean
  send: (channel: string, payload: unknown) => void
}

/** One window's phrases, in the window's own order: index n is its nth phrase. */
export interface WakeWant<P extends WakeWantPage> {
  readonly page: P
  readonly phrases: readonly string[]
}

/** The phrases to listen for: every window's, each once, in the order the windows asked. */
export function listeningPhrases<P extends WakeWantPage>(wants: readonly WakeWant<P>[]): string[] {
  const seen = new Set<string>()
  const list: string[] = []
  for (const want of wants) {
    for (const phrase of want.phrases) {
      if (seen.has(phrase)) continue
      seen.add(phrase)
      list.push(phrase)
    }
  }
  return list
}

/**
 * The window a heard phrase belongs to, the phrase given as its index in
 * `listeningPhrases`, and the phrase's index in that window's own list; null
 * when no window asked for it or every one that did is gone.
 */
export function wakeOwner<P extends WakeWantPage>(
  wants: readonly WakeWant<P>[],
  index: number,
  focusedId: number | null
): { page: P; index: number } | null {
  const phrase = listeningPhrases(wants)[index]
  if (phrase === undefined) return null
  const owners = wants.filter(want => !want.page.isDestroyed() && want.phrases.includes(phrase))
  const owner = owners.find(want => want.page.id === focusedId) ?? owners[0]
  if (!owner) return null
  return { page: owner.page, index: owner.phrases.indexOf(phrase) }
}
