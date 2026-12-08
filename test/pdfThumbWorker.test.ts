import { afterEach, describe, expect, it, vi } from 'vitest'

// pdf.js stood in for: a document whose load waits until it's destroyed, as one does on a dead worker.
const tasks: { destroyed: boolean; destroy: () => Promise<void>; promise: Promise<never> }[] = []
const options: { workerSrc: string; workerPort: unknown } = { workerSrc: '', workerPort: null }
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: options,
  getDocument: () => {
    let reject!: (error: Error) => void
    const task = {
      destroyed: false,
      promise: new Promise<never>((_, no) => (reject = no)),
      destroy: async () => {
        task.destroyed = true
        reject(new Error('Loading aborted'))
      }
    }
    tasks.push(task)
    return task
  }
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?worker&url', () => ({ default: '/pdf.worker.js' }))

class FakeWorker extends EventTarget {
  static made: FakeWorker[] = []
  terminated = false
  constructor(public url: string, public opts?: WorkerOptions) {
    super()
    FakeWorker.made.push(this)
  }
  terminate() {
    this.terminated = true
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('a PDF’s first page when the worker fails (desktop#1476 review)', () => {
  it('ends the reads waiting on a worker that failed after starting, then lets pdf.js start its own', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { pdfFirstPage } = await import('../src/renderer/src/state/pdfThumb')
    const first = pdfFirstPage('data:application/pdf;base64,JVBERi0=', 96)
    await vi.waitFor(() => expect(tasks).toHaveLength(1))
    const [worker] = FakeWorker.made
    expect(options.workerPort).toBe(worker)
    expect(options.workerSrc).toBe('/pdf.worker.js')

    worker.dispatchEvent(new Event('error'))
    await expect(first).resolves.toBeNull()
    expect(tasks[0].destroyed).toBe(true)
    expect(worker.terminated).toBe(true)
    expect(options.workerPort).toBeNull()

    // The next read starts no worker of ours: pdf.js reads from workerSrc.
    const second = pdfFirstPage('data:application/pdf;base64,JVBERi0=', 96)
    await vi.waitFor(() => expect(tasks).toHaveLength(2))
    expect(FakeWorker.made).toHaveLength(1)
    expect(options.workerPort).toBeNull()
    void tasks[1].destroy()
    await expect(second).resolves.toBeNull()
  })
})
