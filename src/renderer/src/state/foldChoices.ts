import { createContext, useContext } from 'react'
import { isDistinct, runKey } from './stepSummaries'

/**
 * The step runs and tool cards the reader opened or closed, per chat, kept while Conduit runs:
 * a running run folded by hand stays folded when the chat opens again, after the phone's
 * ChatRowDisclosureMemory (Open tool cards' ruling: a run the reader opened or closed keeps that
 * choice). Keyed by the chat (profile and id) and the row's key, which history rows repeat in
 * every chat (row-0, row-1, …), or by its tool call's id (foldKeys); only the most recent chats are kept.
 */
export const FOLD_CHAT_LIMIT = 50

const chats = new Map<string, Map<string, boolean>>()

/** The chat a transcript draws, for its rows' fold choices; undefined keeps them for the row's life only. */
export const FoldChat = createContext<string | undefined>(undefined)

export function useFoldChat(): string | undefined {
  return useContext(FoldChat)
}

/** The chat's key: a chat without an id yet (a draft) keeps nothing. */
export function foldChatKey(profile: string | undefined, chatId: string | undefined): string | undefined {
  return chatId ? `${profile ?? ''}\u0000${chatId}` : undefined
}

/**
 * A row's keys, most stable first: a run or a tool card goes by its tool call's id where that id is
 * one of a kind (the same live and in history, whose row keys differ), then by its row key.
 */
export function foldKeys(rowKey: string, toolId?: string | null): string[] {
  const id = toolId?.trim()
  return id && isDistinct(id) ? [`call:${id}`, rowKey] : [rowKey]
}

export function foldChoice(chat: string | undefined, keys: string | string[]): boolean | undefined {
  if (chat === undefined) return undefined
  const rows = chats.get(chat)
  if (!rows) return undefined
  // Read means recent: a chat opened again stays among those kept.
  chats.delete(chat)
  chats.set(chat, rows)
  for (const key of typeof keys === 'string' ? [keys] : keys) {
    const open = rows.get(key)
    if (open !== undefined) return open
  }
  return undefined
}

export function rememberFold(chat: string | undefined, keys: string | string[], open: boolean): void {
  if (chat === undefined) return
  const rows = chats.get(chat) ?? new Map<string, boolean>()
  for (const key of typeof keys === 'string' ? [keys] : keys) rows.set(key, open)
  // Most recent last, so the oldest chat is the first to go.
  chats.delete(chat)
  chats.set(chat, rows)
  while (chats.size > FOLD_CHAT_LIMIT) chats.delete(chats.keys().next().value as string)
}

/** For tests. */
export function forgetFolds(): void {
  chats.clear()
}

/**
 * A `<details>` toggled: kept once it differs from where Settings starts it, or once the reader
 * already picked. React setting `open` as the row mounts, or as Settings changes, toggles it too,
 * and that is not the reader's pick.
 */
export function noteFoldToggle(chat: string | undefined, keys: string | string[], open: boolean, settingOpen: boolean): void {
  if (foldChoice(chat, keys) === undefined && open === settingOpen) return
  rememberFold(chat, keys, open)
}

/** A run's keys: its first tool call's id (runKey, as its summary is kept), then its first row's key. */
export function runFoldKeys(rowId: string, steps: Parameters<typeof runKey>[0]): string[] {
  const id = runKey(steps)
  return id ? [`steps:call:${id}`, `steps:${rowId}`] : [`steps:${rowId}`]
}
