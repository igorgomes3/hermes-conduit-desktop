// @vitest-environment happy-dom
/**
 * A plugin's `previewTheme` (plugins/sdk.tsx, plugins/themes.ts): previewing
 * Conduit's own look paints Conduit, and clearing the preview paints the kept
 * theme again. The kit is a .tsx the node tsconfig cannot type (TS6142), so it
 * is loaded through a variable, as pluginHostListeners.test.ts does.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { $contributions } from '../src/renderer/src/plugins/contributions'
import { choosePluginTheme, clearThemePreview, THEME_CHANGED, type PluginTheme } from '../src/renderer/src/plugins/themes'

interface Kit {
  previewTheme(name: string): void
}

let kit: Kit

beforeAll(async () => {
  const path = '../src/renderer/src/plugins/sdk'
  kit = (await import(/* @vite-ignore */ path)) as Kit
})

const noir: PluginTheme = {
  name: 'noir',
  label: 'Noir',
  colors: { background: '#101010', foreground: '#f0f0f0', primary: '#66aaff' }
}

const sheet = (): HTMLElement | null => document.getElementById('conduit-plugin-theme')

beforeEach(() => {
  $contributions.set([])
  choosePluginTheme(null)
  localStorage.clear()
})

describe('a plugin’s theme preview', () => {
  it('paints Conduit’s own look for `default`, and the picked theme again when the preview is cleared', () => {
    expect(choosePluginTheme(noir)).toBe(true)
    expect(sheet()?.textContent).toContain('--backdrop: #101010;')
    kit.previewTheme('default')
    // Conduit's look, not the theme the plugin has picked.
    expect(sheet()).toBeNull()
    clearThemePreview()
    expect(sheet()?.textContent).toContain('--backdrop: #101010;')
  })

  it('paints a theme a plugin brings while it is previewed, and a name nobody brings changes nothing', () => {
    $contributions.set([{ id: 'themes:noir', pluginId: 'themes', source: 'plugin:themes', area: 'themes', data: noir }])
    kit.previewTheme('noir')
    expect(sheet()?.textContent).toContain('--backdrop: #101010;')
    // A name nobody brings leaves the look alone, as Hermes Desktop leaves it.
    kit.previewTheme('nobody-brings-this')
    expect(sheet()?.textContent).toContain('--backdrop: #101010;')
    // Clearing a preview drops back to Conduit's look when no theme is picked.
    clearThemePreview()
    expect(sheet()).toBeNull()
  })

  it('tells Conduit’s color readers only when the look it paints is another one', () => {
    let said = 0
    const count = () => said++
    window.addEventListener(THEME_CHANGED, count)
    try {
      // Nothing picked, nothing painted: previewing the default changes nothing.
      kit.previewTheme('default')
      expect(said).toBe(0)
      expect(choosePluginTheme(noir)).toBe(true)
      expect(said).toBe(1)
      // Removing the picked theme's sheet is a change; clearing it again is not.
      kit.previewTheme('default')
      expect(said).toBe(2)
      kit.previewTheme('default')
      expect(said).toBe(2)
      clearThemePreview()
      expect(said).toBe(3)
    } finally {
      window.removeEventListener(THEME_CHANGED, count)
    }
  })
})
