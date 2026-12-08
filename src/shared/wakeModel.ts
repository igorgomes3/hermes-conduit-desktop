/**
 * Where the wake phrase's speech model is kept for the listener (issue
 * 1462). The speech engine unpacks the model into IndexedDB under a folder
 * named after the address it was loaded from, and reads every folder there
 * back into memory each time it starts. So the model has one address for as
 * long as it is the same download: the engine unpacks it once and finds it
 * again, and any other folder is a copy nothing will read.
 */

/** Served by the main process to the listener (src/main/wake.ts). */
export const WAKE_MODEL_SCHEME = 'conduit-wake'

/** The engine's IndexedDB database and its object store (Emscripten's IDBFS, mounted at /vosk). */
export const WAKE_MODEL_DB = '/vosk'
export const WAKE_MODEL_STORE = 'FILE_DATA'

/** The address of the download named `key` (its model's name, size and time). */
export function wakeModelUrl(key: string): string {
  return `${WAKE_MODEL_SCHEME}://model/${encodeURIComponent(key)}.tar.gz`
}

/** The key in an address the listener asks for, or null when it isn't one of these. */
export function wakeModelKeyOf(url: string): string | null {
  try {
    const asked = new URL(url)
    const match = /^\/([^/]+)\.tar\.gz$/.exec(asked.pathname)
    return asked.protocol === `${WAKE_MODEL_SCHEME}:` && asked.hostname === 'model' && match ? decodeURIComponent(match[1]) : null
  } catch {
    return null
  }
}

/** The folder the engine unpacks `url` into: vosk-browser's own rule. */
export function wakeModelFolder(url: string): string {
  return `${WAKE_MODEL_DB}/${url.replace(/[\W]/g, '_')}`
}

/** The stored paths outside `keep` (a folder, or null when no model is kept): the copies to delete. */
export function staleWakeModelPaths(paths: readonly string[], keep: string | null): string[] {
  return paths.filter(path => !keep || (path !== keep && !path.startsWith(keep + '/')))
}
