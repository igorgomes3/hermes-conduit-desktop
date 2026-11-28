/**
 * Where the Live call shortcut takes its call. The chat on screen owns it, as
 * its Call pill does; another dashboard's chat docked over the chat pane owns
 * its own, in its page. Every other case keeps the small window of its own:
 * no chat on screen (another section, a signed-out window), a signed-out or
 * disconnected host, or a call already running, whose window comes forward
 * instead of a second call taking the microphone.
 */
export type LiveCallTarget = 'chat' | 'docked' | 'window'

export function liveCallTarget(input: {
  /** The Chats screen is open, its chat pane showing (a chat, or a new chat's draft). */
  onChats: boolean
  connected: boolean
  /** A call runs in the main window's chat, in a docked chat, or in the Live call window. */
  running: boolean
  /** Another dashboard's chat is docked over the main window's chat pane. */
  docked: boolean
}): LiveCallTarget {
  if (!input.onChats || !input.connected || input.running) return 'window'
  return input.docked ? 'docked' : 'chat'
}
