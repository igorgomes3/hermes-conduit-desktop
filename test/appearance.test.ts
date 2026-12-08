import { afterEach, describe, expect, it, vi } from 'vitest'
import { accentStyle, applyFaceShape, faceRadius, fontFamily, readFaceShape, hex, markColor, swatchColor } from '../src/renderer/src/state/appearance'

describe('accent', () => {
  it('keeps theme.css for amber', () => {
    expect(accentStyle('amber')).toBe('')
  })
  it('gives each mode its own shade and a readable ink', () => {
    const css = accentStyle('blue')
    expect(css).toContain('--accent: #5494fa;')
    expect(css).toMatch(/prefers-color-scheme: light\) \{ :root \{ --accent: #1f5ccc;/)
    expect(css).toContain('--accent-ink: #000000;')
    expect(css).toContain('--accent-ink: #ffffff;')
  })
  it('shows the swatch in the window mode', () => {
    expect(swatchColor('amber', true)).toBe('#e0ab47')
    expect(swatchColor('green', false)).toBe(hex([0.09, 0.47, 0.27]))
  })
  it('shows a custom swatch in the shade the window draws, not the pick', async () => {
    // hermes-conduit issue 4195: a pastel blue is darkened in Light, kept in Dark.
    const { customSwatchColor, customShades, hsl, parseHex } = await import('../src/renderer/src/state/appearance')
    expect(customSwatchColor('#A7C6FF', true)).toBe('#a7c6ff')
    const light = customSwatchColor('#A7C6FF', false)
    expect(light).not.toBe('#a7c6ff')
    expect(light).toBe(hex(customShades('#A7C6FF').light))
    expect(accentStyle('#A7C6FF')).toContain(`prefers-color-scheme: light) { :root { --accent: ${light};`)
    // The shade keeps the pick's hue.
    expect(hsl(parseHex(light))[0]).toBeCloseTo(hsl(parseHex('#A7C6FF'))[0], 0)
  })
  it('picks the mark with more contrast', () => {
    expect(markColor([1, 1, 1])).toBe('#000000')
    expect(markColor([0.1, 0.1, 0.4])).toBe('#ffffff')
  })
})

describe('chat text style', () => {
  it('leaves the default alone and keeps code monospace for Mono', () => {
    expect(fontFamily('standard')).toBeNull()
    expect(fontFamily('mono')).toBe('var(--mono)')
    expect(fontFamily('serif')).toContain('serif')
  })
})

describe('avatar shape', () => {
  it('gives the squircle the app mark corner and the circle half the side', () => {
    expect(faceRadius('squircle')).toBe('28.57%')
    expect(faceRadius('circle')).toBe('50%')
  })

  describe('kept on this computer', () => {
    afterEach(() => vi.unstubAllGlobals())
    const setUp = () => {
      const kept = new Map<string, string>()
      const root = new Map<string, string>()
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
        removeItem: (key: string) => kept.delete(key)
      })
      vi.stubGlobal('document', {
        documentElement: {
          style: {
            setProperty: (name: string, value: string) => root.set(name, value),
            removeProperty: (name: string) => root.delete(name)
          }
        }
      })
      return { kept, root }
    }

    it('keeps a circle under the phone key and sets it on the root', () => {
      const { kept, root } = setUp()
      expect(readFaceShape()).toBe('squircle')
      applyFaceShape('circle')
      expect(kept.get('conduit.botFaceStyle')).toBe('circle')
      expect(root.get('--face-radius')).toBe('50%')
      expect(readFaceShape()).toBe('circle')
    })

    it('leaves the squircle to the stylesheet and forgets the key', () => {
      const { kept, root } = setUp()
      applyFaceShape('circle')
      applyFaceShape('squircle')
      expect(kept.has('conduit.botFaceStyle')).toBe(false)
      expect(root.has('--face-radius')).toBe(false)
      expect(readFaceShape()).toBe('squircle')
    })

    it('reads an unknown value as the squircle', () => {
      const { kept } = setUp()
      kept.set('conduit.botFaceStyle', 'hexagon')
      expect(readFaceShape()).toBe('squircle')
    })
  })
})

describe('a color of your own', () => {
  it('keeps a pick that reads and moves one that does not', async () => {
    const { customShades, contrast, accentStyle } = await import('../src/renderer/src/state/appearance')
    const { dark, light } = customShades('#E36140')
    expect(contrast(dark, [0.045, 0.052, 0.072])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light, [0.94, 0.95, 0.98])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light, [1, 1, 1])).toBeGreaterThanOrEqual(4.5)
    const yellow = customShades('#FFFF00')
    expect(yellow.dark).toEqual([1, 1, 0])
    expect(contrast(yellow.light, [1, 1, 1])).toBeGreaterThanOrEqual(4.5)
    expect(accentStyle('#E36140')).toContain('--accent-ink: #ffffff;')
  })
})
