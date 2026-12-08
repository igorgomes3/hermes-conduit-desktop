import { describe, expect, it } from 'vitest'
import { dataUrlBytes, pdfFirstPage } from '../src/renderer/src/state/pdfThumb'

describe('a PDF’s first page (desktop#1420)', () => {
  it('reads the bytes a base64 data URL holds, and nothing from any other', () => {
    expect([...(dataUrlBytes('data:application/pdf;base64,JVBERi0=') ?? [])]).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d])
    expect(dataUrlBytes('data:application/pdf,%25PDF')).toBeNull()
    expect(dataUrlBytes('https://example.com/a.pdf')).toBeNull()
    expect(dataUrlBytes('data:application/pdf;base64,***')).toBeNull()
  })

  it('draws nothing from a URL it can’t read, without loading pdf.js', async () => {
    await expect(pdfFirstPage('https://example.com/a.pdf', 96)).resolves.toBeNull()
  })
})
