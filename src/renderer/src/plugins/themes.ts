/**
 * Themes that Hermes Desktop plugins bring (`themes` contributions), drawn
 * with Conduit's own colors: a Hermes theme is a palette of named colors
 * (background, foreground, card, primary, ...), and each one is put on the
 * Conduit variables that play its part. Settings > Appearance lists them.
 *
 * The picked theme is kept whole on this computer, so it paints at launch
 * before any plugin has loaded, and stays after its plugin is turned off
 * until another look is picked.
 *
 * No React here, so the tests read it directly.
 */
import { atom } from 'nanostores'
import { isLive } from './contributions'

export const THEMES_AREA = 'themes'

/** Hermes Desktop's `DesktopThemeColors`. */
export interface PluginThemeColors {
  background: string
  foreground: string
  primary: string
  card?: string
  cardForeground?: string
  muted?: string
  mutedForeground?: string
  popover?: string
  popoverForeground?: string
  primaryForeground?: string
  secondary?: string
  secondaryForeground?: string
  accent?: string
  accentForeground?: string
  border?: string
  input?: string
  ring?: string
  midground?: string
  destructive?: string
  destructiveForeground?: string
  sidebarBackground?: string
  sidebarBorder?: string
  userBubble?: string
  userBubbleBorder?: string
}

/** Hermes Desktop's `DesktopTheme`, the parts Conduit reads. */
export interface PluginTheme {
  name: string
  label: string
  description?: string
  /** The light palette; also the only one when `darkColors` is left out. */
  colors: PluginThemeColors
  darkColors?: PluginThemeColors
  typography?: { fontSans?: string; fontMono?: string }
  /** Written against Hermes Desktop's markup, so Conduit doesn't apply it. */
  customCSS?: string
}

/** A color or a font list as a stylesheet may hold it: nothing that could end the declaration or fetch anything. */
export function safeValue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 200) return null
  if (!/^[#\w\s(),.%/+'"-]+$/.test(text)) return null
  if (/url\s*\(|expression\s*\(|@|\\/i.test(text)) return null
  return text
}

const REQUIRED: readonly (keyof PluginThemeColors)[] = ['background', 'foreground', 'primary']

function validColors(value: unknown): value is PluginThemeColors {
  if (!value || typeof value !== 'object') return false
  const colors = value as Record<string, unknown>
  return REQUIRED.every(key => safeValue(colors[key]) !== null)
}

/** Hermes' own shape check (name, label, the three colors a theme can't do without), with every value safe to write. */
export function isValidTheme(value: unknown): value is PluginTheme {
  if (!value || typeof value !== 'object') return false
  const theme = value as Partial<PluginTheme>
  if (typeof theme.name !== 'string' || !theme.name.trim() || typeof theme.label !== 'string' || !theme.label.trim()) return false
  if (!validColors(theme.colors)) return false
  return theme.darkColors === undefined || validColors(theme.darkColors)
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa` as 0..1 channels; any other notation is not read (null). */
export function channels(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim())?.[1]
  if (!hex) return null
  const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex
  return [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16) / 255) as [number, number, number]
}

/** Whether a background is a dark one, by its luminance; a color that can't be read counts as dark, Conduit's own default. */
export function isDarkColor(color: string): boolean {
  const rgb = channels(color)
  if (!rgb) return true
  const [r, g, b] = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4
}

const mix = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`

/** Conduit's variables for one palette. `dark`: whether the palette is a dark one, which sets the strengths of the washes. */
export function themeVariables(colors: PluginThemeColors, dark: boolean): Record<string, string> {
  const pick = (key: keyof PluginThemeColors, fallback: string) => safeValue(colors[key]) ?? fallback
  const background = pick('background', '#0b0d12')
  const text = pick('foreground', '#ffffff')
  const primary = pick('primary', '#e0ab47')
  const card = pick('card', background)
  const popover = pick('popover', card)
  const border = pick('border', mix(text, dark ? 12 : 14))
  const quiet = pick('mutedForeground', mix(text, 62))
  const side = pick('sidebarBackground', background)
  const ink = pick('primaryForeground', isDarkColor(primary) ? '#ffffff' : '#1a1408')
  const fill = pick('userBubble', primary)
  // A theme's own bubble color carries the theme's text; the primary carries its own ink.
  const fillInk = safeValue(colors.userBubble) ? text : ink
  return {
    'color-scheme': dark ? 'dark' : 'light',
    '--accent': primary,
    '--accent-strong': `color-mix(in srgb, ${primary} 86%, black)`,
    '--accent-hover': dark ? `color-mix(in srgb, ${primary} 70%, white)` : `color-mix(in srgb, ${primary} 78%, black)`,
    '--accent-fill': fill,
    '--accent-fill-2': `color-mix(in srgb, ${fill} 86%, black)`,
    '--accent-ink': fillInk,
    '--accent-soft': mix(primary, dark ? 14 : 12),
    '--accent-line': mix(primary, dark ? 25 : 30),
    '--accent-time': mix(primary, dark ? 75 : 85),
    '--bubble-shadow': `0 6px 14px ${mix(fill, dark ? 16 : 18)}`,
    '--aura': pick('midground', pick('ring', pick('accent', primary))),
    '--danger': pick('destructive', dark ? '#ff6b6b' : '#d43c3c'),
    '--backdrop': background,
    // The bot's glow stays, over the theme's background.
    '--canvas': `radial-gradient(60% 70% at 55% 18%, color-mix(in srgb, var(--glow, ${primary}) ${dark ? 20 : 16}%, transparent), transparent 70%), ${background}`,
    '--bar': mix(background, dark ? 55 : 60),
    '--rail': mix(side, dark ? 35 : 45),
    '--list': mix(side, dark ? 25 : 35),
    '--composer': mix(card, 96),
    '--glass': mix(card, dark ? 58 : 62),
    '--glass-strong': mix(popover, dark ? 82 : 86),
    '--glass-line': mix(border, 70),
    '--surface': mix(text, dark ? 5 : 4),
    '--surface-hover': mix(text, dark ? 8 : 7),
    '--field': mix(text, dark ? 7 : 5),
    '--line': mix(border, 55),
    '--line-strong': border,
    '--text': text,
    '--text-2': mix(text, dark ? 75 : 80),
    '--text-3': quiet,
    '--text-4': mix(quiet, 75),
    '--code-bg': mix(text, dark ? 6 : 5),
    '--menu': popover
  }
}

const declarations = (vars: Record<string, string>) =>
  Object.entries(vars)
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ')

/**
 * The stylesheet a theme adds over theme.css. A theme with two palettes
 * follows Conduit's Light and Dark; one with a single palette looks the same
 * in both, light or dark as its background is.
 */
export function themeStyle(theme: PluginTheme): string {
  const fonts: Record<string, string> = {}
  const sans = safeValue(theme.typography?.fontSans)
  const mono = safeValue(theme.typography?.fontMono)
  if (sans) fonts['--font'] = sans
  if (mono) fonts['--mono'] = mono
  const single = !theme.darkColors
  const light = theme.colors
  const dark = theme.darkColors ?? theme.colors
  const darkVars = { ...themeVariables(dark, single ? isDarkColor(dark.background) : true), ...fonts }
  const lightVars = single ? darkVars : { ...themeVariables(light, false), ...fonts }
  return `:root { ${declarations(darkVars)} }\n@media (prefers-color-scheme: light) { :root { ${declarations(lightVars)} } }`
}

// --- the pick ------------------------------------------------------------------

const KEY = 'conduit.pluginTheme.v1'
const STYLE_ID = 'conduit-plugin-theme'
/** Fired when the look changes, as an accent change is: what copies Conduit's colors reads them again. */
export const THEME_CHANGED = 'conduit:accent-changed'

function readStored(): PluginTheme | null {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null')
    return isValidTheme(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The theme in use, or null for Conduit's own look. */
export const $pluginTheme = atom<PluginTheme | null>(readStored())

/** Only what Conduit reads is kept: a theme's CSS and anything else it carries is left behind. */
function kept(theme: PluginTheme): PluginTheme {
  const palette = (colors: PluginThemeColors): PluginThemeColors =>
    Object.fromEntries(Object.entries(colors).flatMap(([key, value]) => (safeValue(value) ? [[key, safeValue(value)]] : []))) as unknown as PluginThemeColors
  return {
    name: theme.name,
    label: theme.label,
    ...(typeof theme.description === 'string' ? { description: theme.description } : {}),
    colors: palette(theme.colors),
    ...(theme.darkColors ? { darkColors: palette(theme.darkColors) } : {}),
    ...(theme.typography ? { typography: { fontSans: theme.typography.fontSans, fontMono: theme.typography.fontMono } } : {})
  }
}

function paint(theme: PluginTheme | null): void {
  if (typeof document === 'undefined') return
  let style = document.getElementById(STYLE_ID)
  // A look that is already the painted one tells the color readers nothing new.
  const changed = theme !== null || style !== null
  if (!theme) {
    style?.remove()
  } else {
    if (!style) {
      style = document.createElement('style')
      style.id = STYLE_ID
      // Before the accent's sheet: an accent picked in Appearance still colors over the theme's.
      const accent = document.getElementById('conduit-accent')
      if (accent) document.head.insertBefore(style, accent)
      else document.head.appendChild(style)
    }
    style.textContent = themeStyle(theme)
  }
  if (changed) window.dispatchEvent(new Event(THEME_CHANGED))
}

/** Picks a theme (or Conduit's own look with null), paints it and keeps it. False for a theme Conduit can't use. */
export function choosePluginTheme(theme: PluginTheme | null): boolean {
  if (theme && !isValidTheme(theme)) return false
  const next = theme ? kept(theme) : null
  $pluginTheme.set(next)
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // Painted until Conduit quits.
  }
  paint(next)
  return true
}

/** Paints a theme without keeping it (a plugin's preview); `clearThemePreview` paints the kept one again. */
export function previewPluginTheme(theme: PluginTheme): void {
  if (isValidTheme(theme)) paint(kept(theme))
}
/** Paints Conduit's own look without keeping it: a plugin previews the default, not the theme it has picked. */
export function previewOwnLook(): void {
  paint(null)
}
export function clearThemePreview(): void {
  paint($pluginTheme.get())
}

/**
 * At startup, before the first paint, after the accent's sheet is in place;
 * and when another window picked a look, which is read from storage again.
 */
export function applyStoredPluginTheme(): void {
  const stored = readStored()
  const now = $pluginTheme.get()
  if (JSON.stringify(stored) !== JSON.stringify(now)) $pluginTheme.set(stored)
  if (stored || (typeof document !== 'undefined' && document.getElementById(STYLE_ID))) paint(stored)
}

export interface ListedTheme {
  theme: PluginTheme
  /** The plugin that brings it, or null for the kept theme of a plugin that is off. */
  pluginId: string | null
}

/** The themes to offer: those loaded plugins bring, one per name, then the kept one if its plugin isn't loaded. */
export function listedThemes(contributions: readonly { area: string; pluginId: string; data?: unknown; enabled?: boolean; when?: () => boolean }[], keptTheme: PluginTheme | null): ListedTheme[] {
  const listed: ListedTheme[] = []
  for (const each of contributions) {
    if (each.area !== THEMES_AREA || !isLive(each) || !isValidTheme(each.data)) continue
    const name = each.data.name
    if (!listed.some(other => other.theme.name === name)) listed.push({ theme: each.data, pluginId: each.pluginId })
  }
  if (keptTheme && !listed.some(each => each.theme.name === keptTheme.name)) listed.push({ theme: keptTheme, pluginId: null })
  return listed
}

/**
 * The kept theme follows its plugin: when a loaded plugin offers a theme of
 * the kept one's name with other colors (the plugin was updated), the new
 * colors are painted and kept.
 */
export function refreshKeptTheme(contributions: Parameters<typeof listedThemes>[0]): void {
  const now = $pluginTheme.get()
  if (!now) return
  const offered = listedThemes(contributions, null).find(each => each.theme.name === now.name)
  if (offered && JSON.stringify(kept(offered.theme)) !== JSON.stringify(now)) choosePluginTheme(offered.theme)
}

/**
 * Light, Dark or System as chosen now. The main process keeps the choice and
 * the preload reads it once at launch, so whoever changes it says so here.
 */
export const $themeChoice = atom<'light' | 'dark' | 'system'>((typeof window !== 'undefined' && window.conduit?.theme) || 'system')
export function chooseThemeMode(choice: 'light' | 'dark' | 'system'): void {
  $themeChoice.set(choice)
  window.conduit.setTheme(choice)
}
