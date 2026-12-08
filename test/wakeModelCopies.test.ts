import { mkdtemp, mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WakeModels } from '../src/main/wakeModels'
import { staleWakeModelPaths, wakeModelFolder, wakeModelKeyOf, wakeModelUrl } from '../src/shared/wakeModel'
import { pruneWakeModelCopies } from '../src/renderer/src/state/wakeModelCopies'

// Issue 1462: every start of the listener loaded the model from a new blob: address, the speech engine kept
// each under a folder named after it, and read them all into memory at the next start (152 copies, 8.4 GB).

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the wake model has one address per download', () => {
  it('names the same folder every time, and another for another download', () => {
    const url = wakeModelUrl('vosk-model-small-pt-0.3-32000000-1765000000000')
    expect(url).toBe('conduit-wake://model/vosk-model-small-pt-0.3-32000000-1765000000000.tar.gz')
    expect(wakeModelKeyOf(url)).toBe('vosk-model-small-pt-0.3-32000000-1765000000000')
    expect(wakeModelFolder(url)).toBe('/vosk/conduit_wake___model_vosk_model_small_pt_0_3_32000000_1765000000000_tar_gz')
    expect(wakeModelFolder(wakeModelUrl('other-1-2'))).not.toBe(wakeModelFolder(url))
  })

  it('reads no key from another address', () => {
    for (const url of ['conduit-wake://other/k.tar.gz', 'conduit-wake://model/a/b.tar.gz', 'conduit-wake://model/k.zip', 'https://model/k.tar.gz', 'nope']) {
      expect(wakeModelKeyOf(url)).toBeNull()
    }
  })

  it('keys a download by its model, size and time', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'wake-')), 'wake-model')
    const models = new WakeModels(dir, async () => new Response(null, { status: 500 }))
    expect(await models.copyKey()).toBeNull()
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'model.json'), JSON.stringify({ lang: 'pt', name: 'vosk-model-small-pt-0.3', label: 'Portuguese' }))
    expect(await models.copyKey()).toBeNull()
    await writeFile(join(dir, 'model.tar.gz'), 'abcde')
    await utimes(join(dir, 'model.tar.gz'), 1765000000, 1765000000)
    expect(await models.copyKey()).toBe('vosk-model-small-pt-0.3-5-1765000000000')
    expect(await models.copyKey()).toBe('vosk-model-small-pt-0.3-5-1765000000000')
    await utimes(join(dir, 'model.tar.gz'), 1765000100, 1765000100)
    expect(await models.copyKey()).toBe('vosk-model-small-pt-0.3-5-1765000100000')
    expect(JSON.parse(await readFile(join(dir, 'model.json'), 'utf8')).lang).toBe('pt')
  })

  it('is what the listener loads: no blob: address, and the page may fetch the scheme', () => {
    const listener = source('../src/renderer/src/wake/main.ts')
    expect(listener).not.toContain('createObjectURL')
    expect(listener.indexOf('pruneWakeModelCopies(')).toBeLessThan(listener.indexOf('createModel(url'))
    expect(source('../src/renderer/wake.html')).toMatch(/connect-src[^"]* conduit-wake:/)
    expect(source('../src/main/index.ts')).toMatch(/registerPageScheme\([^)]*WAKE_MODEL_PRIVILEGES/)
  })

  it("follows the folder rule of the vosk-browser it's pinned to", () => {
    // wakeModelFolder repeats 0.0.8's `"/vosk/" + modelUrl.replace(/[\W]/g, "_")`: read it again before moving the pin.
    expect(JSON.parse(source('../package.json')).devDependencies['vosk-browser']).toBe('0.0.8')
  })
})

describe('the copies nothing reads', () => {
  const keep = '/vosk/conduit_wake___model_k_tar_gz'
  const old = ['/vosk/blob_file____1', '/vosk/blob_file____1/am', '/vosk/blob_file____1/am/final.mdl', '/vosk/blob_file____2', '/vosk/blob_file____2/extracted.ok']
  const kept = [keep, keep + '/am', keep + '/am/final.mdl', keep + '/extracted.ok']

  it('are every path outside the kept folder', () => {
    expect(staleWakeModelPaths([...old, ...kept, keep + '_2/x'], keep)).toEqual([...old, keep + '_2/x'])
    expect(staleWakeModelPaths([...old, ...kept], null)).toEqual([...old, ...kept])
  })

  /** IndexedDB as far as the cleanup uses it. */
  function fakeIdb(paths: string[] | null, store = 'FILE_DATA') {
    const opened: string[] = []
    const later = (run: () => void) => void queueMicrotask(run)
    const factory = {
      databases: async () => (paths ? [{ name: '/vosk', version: 21 }] : [{ name: 'conduit-kept-answers', version: 1 }]),
      open(name: string) {
        opened.push(name)
        const request: Record<string, unknown> = {}
        const db = {
          objectStoreNames: { contains: (asked: string) => asked === store },
          close: () => opened.push('closed'),
          transaction(_name: string, mode: string) {
            expect(mode).toBe('readwrite')
            const transaction: Record<string, unknown> = { oncomplete: null }
            transaction.objectStore = () => ({
              getAllKeys() {
                const keys: Record<string, unknown> = { result: [...paths!] }
                later(() => {
                  ;(keys.onsuccess as () => void)()
                  later(() => (transaction.oncomplete as () => void)())
                })
                return keys
              },
              delete: (path: string) => void paths!.splice(paths!.indexOf(path), 1)
            })
            return transaction
          }
        }
        request.result = db
        later(() => (request.onsuccess as () => void)())
        return request
      }
    }
    return { factory: factory as unknown as IDBFactory, opened }
  }

  it('are deleted, and the kept folder stays', async () => {
    const paths = [...old, ...kept]
    const idb = fakeIdb(paths)
    expect(await pruneWakeModelCopies(keep, idb.factory)).toBe(old.length)
    expect(paths).toEqual(kept)
    expect(idb.opened).toEqual(['/vosk', 'closed'])
    expect(await pruneWakeModelCopies(keep, idb.factory)).toBe(0)
  })

  it('all go once no model is kept', async () => {
    const paths = [...old, ...kept]
    expect(await pruneWakeModelCopies(null, fakeIdb(paths).factory)).toBe(old.length + kept.length)
    expect(paths).toEqual([])
  })

  it("leave IndexedDB alone where the engine never ran: opening its database would make it", async () => {
    const idb = fakeIdb(null)
    expect(await pruneWakeModelCopies(keep, idb.factory)).toBe(0)
    expect(idb.opened).toEqual([])
    const empty = fakeIdb([...old], 'other')
    expect(await pruneWakeModelCopies(keep, empty.factory)).toBe(0)
    expect(empty.opened).toEqual(['/vosk', 'closed'])
    expect(await pruneWakeModelCopies(keep, undefined)).toBe(0)
  })

  it('are cleared when Conduit opens and when the model changes, never mid-download', () => {
    const app = source('../src/renderer/src/App.tsx')
    expect(app).toContain('window.conduit.wake.modelCopy().then(prune')
    expect(app).toMatch(/if \(!state\.downloading\) prune\(state\.copy\)/)
  })
})
