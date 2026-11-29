/**
 * The Live call shortcut's key, shared by the main window and a chat window
 * whose page runs a call. Wayland may refuse Electron's global shortcut, so
 * each window listens for the same keys itself; a docked chat's webview and
 * a call window never hand their key to the main window.
 */
export type LiveCallKeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'isComposing'>

/** Ctrl (or ⌘) + Shift + L, unless Settings is recording a shortcut. */
export function isLiveCallKey(event: LiveCallKeyEvent, recording: boolean): boolean {
  return (
    !event.repeat &&
    !event.isComposing &&
    !recording &&
    !event.altKey &&
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    event.key.toLowerCase() === 'l'
  )
}
