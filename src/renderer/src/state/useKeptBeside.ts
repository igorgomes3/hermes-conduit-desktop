import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * The workstream open in a Bot Chat's Work panel, kept for that Bot Chat
 * (Eric, 2026-12-05): moving to another bot, another tab or closing the panel
 * keeps it, and coming back finds it open, until Back or Open Chat. Kept by
 * dashboard and chat for this session. The main window and a chat's own
 * window share it, so the two keep the same rule (desktop#1416).
 */
export function useKeptBeside<Chat>(host: string | null | undefined, chatId: string | null | undefined) {
  const [beside, setBeside] = useState<Chat | null>(null)
  const kept = useRef(new Map<string, Chat>())
  const key = host && chatId ? `${host}\n${chatId}` : null
  useLayoutEffect(() => {
    setBeside(key ? (kept.current.get(key) ?? null) : null)
  }, [key])
  const keep = useCallback(
    (next: Chat | null) => {
      setBeside(next)
      if (!key) return
      if (next) kept.current.set(key, next)
      else kept.current.delete(key)
    },
    [key]
  )
  return [beside, keep] as const
}
