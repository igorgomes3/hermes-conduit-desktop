/**
 * A PDF's first page as a small picture, for the Artifacts list (desktop#1420,
 * after the phone's ArtifactPDFThumbnail). pdf.js loads only when the first
 * PDF row needs it, and parses in its own worker; where a worker can't start,
 * pdf.js reads on this thread instead.
 */
/// <reference types="vite/client" />
import type * as PdfJs from 'pdfjs-dist'

let loading: Promise<typeof PdfJs> | undefined

function pdfjs(): Promise<typeof PdfJs> {
  return (loading ??= (async () => {
    const [lib, { default: workerUrl }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?worker&url')])
    // One copy of the worker in the app: started here, or read by pdf.js on this thread where a worker can't start.
    lib.GlobalWorkerOptions.workerSrc = workerUrl
    try {
      lib.GlobalWorkerOptions.workerPort = new Worker(workerUrl)
    } catch {
      // pdf.js falls back to workerSrc.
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
  try {
    const lib = await pdfjs()
    if (signal?.aborted) return null
    task = lib.getDocument({ data, stopAtErrors: false })
    signal?.addEventListener('abort', () => void task?.destroy(), { once: true })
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
    void task?.destroy()
  }
}
