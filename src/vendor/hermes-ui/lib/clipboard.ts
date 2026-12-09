/** Written for Conduit (not a copy): text onto the clipboard, a throw when the system refuses. */
export async function writeClipboardText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
}
