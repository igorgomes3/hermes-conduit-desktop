/**
 * Deletes the wake phrase model copies nothing reads (issue 1462): an earlier
 * version left another unpacked copy at every start of the listener, in
 * IndexedDB, and each start read them all back into memory. Run when
 * Conduit opens (the wake phrase may be off by now) and by the listener
 * before it loads the model.
 */
import { WAKE_MODEL_DB, WAKE_MODEL_STORE, staleWakeModelPaths } from '../../../shared/wakeModel'

const done = (request: IDBRequest | IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    if ('oncomplete' in request) {
      request.oncomplete = () => resolve()
      request.onabort = () => reject(request.error)
    } else request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

/** Keeps the folder `keep` (null: nothing) and deletes the rest; says how many stored files went. */
export async function pruneWakeModelCopies(keep: string | null, idb: IDBFactory | undefined = globalThis.indexedDB): Promise<number> {
  // Opening a database that isn't there would make it: only an engine that has run has one.
  if (!idb?.databases || !(await idb.databases()).some(db => db.name === WAKE_MODEL_DB)) return 0
  const open = idb.open(WAKE_MODEL_DB)
  await done(open)
  const db = open.result
  try {
    if (!db.objectStoreNames.contains(WAKE_MODEL_STORE)) return 0
    const transaction = db.transaction(WAKE_MODEL_STORE, 'readwrite')
    const store = transaction.objectStore(WAKE_MODEL_STORE)
    // The paths alone: a copy's files are tens of megabytes and aren't read to be deleted.
    const keys = store.getAllKeys()
    let stale: string[] = []
    keys.onsuccess = () => {
      stale = staleWakeModelPaths(keys.result.map(String), keep)
      for (const path of stale) store.delete(path)
    }
    await done(transaction)
    return stale.length
  } finally {
    db.close()
  }
}
