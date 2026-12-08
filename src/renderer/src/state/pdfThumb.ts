/**
 * A PDF's first page as a small picture, for the Artifacts list (desktop#1420,
 * after the phone's ArtifactPDFThumbnail). pdf.js loads only when the first
 * PDF row needs it, and parses in its own worker. Where the worker can't
 * start, or fails once started, the reads waiting on it end with the glyph and
 * pdf.js loads again without it, reading from workerSrc as it manages workers
 * itself (desktop#1476 review).
 */
/// <reference types="vite/client" />
import type * as PdfJs from 'pdfjs-dist'

let loading: Promise<typeof PdfJs> | undefined
/** Reads in flight, ended when the worker fails under them. */
const reading = new Set<PdfJs.PDFDocumentLoadingTask>()
/** Set once our own worker failed: pdf.js starts its own from workerSrc after that. */
let ownWorkerFailed = false

function pdfjs(): Promise<typeof PdfJs> {
  return (loading ??= (async () => {
    const [lib, { default: workerUrl }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?worker&url')])
    // One copy of the worker in the app: started here, or by pdf.js from workerSrc once ours failed.
    lib.GlobalWorkerOptions.workerSrc = workerUrl
    lib.GlobalWorkerOptions.workerPort = null
    if (ownWorkerFailed) return lib
    try {
      // The build bundles the worker as a classic script; the dev server serves it as a module.
      const worker = new Worker(workerUrl, { type: import.meta.env.DEV ? 'module' : 'classic' })
      worker.addEventListener('error', () => {
        ownWorkerFailed = true
        worker.terminate()
        if (lib.GlobalWorkerOptions.workerPort === worker) lib.GlobalWorkerOptions.workerPort = null
        loading = undefined
        for (const task of reading) void task.destroy()
      }, { once: true })
      lib.GlobalWorkerOptions.workerPort = worker
    } catch {
      ownWorkerFailed = true
    }
    return lib
  })().catch(error => {
    loading = undefined
    throw error
  }))
}

/** The bytes a `data:` URL holds; null for one that isn't base64. */
export function dataUrlBytes(url: string): Uint8Array | null {
  const match = /^data:[^,]*;base64,/i.exec(url)
  if (!match) return null
  try {
    const binary = atob(url.slice(match[0].length))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/**
 * Page 1 of the PDF a `data:` URL holds, drawn with its longer edge at `edge`
 * pixels, as a PNG data URL; null when it can't be opened or drawn.
 */
export async function pdfFirstPage(url: string, edge: number, signal?: AbortSignal): Promise<string | null> {
  const data = dataUrlBytes(url)
  if (!data || signal?.aborted) return null
  let task: PdfJs.PDFDocumentLoadingTask | undefined
  const stop = () => void task?.destroy()
  try {
    const lib = await pdfjs()
    if (signal?.aborted) return null
    task = lib.getDocument({ data, stopAtErrors: false })
    reading.add(task)
    signal?.addEventListener('abort', stop, { once: true })
    const doc = await task.promise
    const page = await doc.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const longer = Math.max(base.width, base.height)
    if (!longer) return null
    const viewport = page.getViewport({ scale: edge / longer })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const context = canvas.getContext('2d')
    if (!context) return null
    // A page without a background of its own draws on white, as a reader shows it.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context, canvas, viewport }).promise
    return signal?.aborted ? null : canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    signal?.removeEventListener('abort', stop)
    if (task) reading.delete(task)
    void task?.destroy()
  }
}
