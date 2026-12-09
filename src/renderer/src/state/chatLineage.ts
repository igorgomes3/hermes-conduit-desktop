/**
 * A chat's lineage root where a window of its own needs it: the id its category is filed under,
 * which a compacted chat keeps (issue 3658). The chat list has it on its row; Quick Ask keeps no
 * list of its own, so its pop-out reads the list's first page (issue 1099), as a docked chat's
 * does when it was opened without one (issue 1483).
 */
import { chatListPath, rowsFromResponse, type ChatRow } from './chats'
import type { ChatWindowRequest } from '../../../shared/ipc'

/** The same profile, in any case, with `default` for a missing one, as the chat list matches a row. */
const sameProfile = (a?: string, b?: string) => (a ?? 'default').toLowerCase() === (b ?? 'default').toLowerCase()

/** A list that doesn't answer by then leaves the window as it was: the pop-out isn't held up for it. */
const READ_TIMEOUT_MS = 4_000

/** A row's lineage root from the list, where it differs from the chat's own id. */
export function lineageRootOf(rows: readonly ChatRow[] | null | undefined, id: string, profile?: string): string | undefined {
  const root = rows?.find(row => row.id === id && sameProfile(row.profile, profile))?.lineageRoot
  return root && root !== id ? root : undefined
}

type Http = (method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown, timeoutMs?: number) => Promise<unknown>

/**
 * The chat's lineage root, from the chat list's first page: a chat compacted while it lived in
 * Quick Ask is filed under its first session, and its window needs that id to unfile it when the
 * chat is deleted there (issue 3658). A failed read answers undefined, so the window opens as before.
 */
export async function readLineageRoot(http: Http, id: string, profile?: string): Promise<string | undefined> {
  const rows = await http('GET', chatListPath(0), undefined, READ_TIMEOUT_MS)
    .then(rowsFromResponse)
    .catch(() => null)
  return lineageRootOf(rows, id, profile)
}

/**
 * The request a pop-out opens its window with: the chat, and its lineage root where it has one, so
 * a delete from the window unfiles the category the chat is filed under (issue 3658). Quick Ask
 * never has it, and a docked chat opened from Artifacts, a Tasks run or a waiting row off the
 * list's page came without it (issue 1483): those read the list. A request that brings its root
 * goes as it is.
 */
export async function popOutRequest(http: Http, chat: ChatWindowRequest): Promise<ChatWindowRequest> {
  if (chat.lineageRoot) return chat
  const lineageRoot = await readLineageRoot(http, chat.id, chat.profile)
  return { ...chat, ...(lineageRoot ? { lineageRoot } : {}) }
}
