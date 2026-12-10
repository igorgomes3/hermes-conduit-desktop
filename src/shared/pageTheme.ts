/**
 * The look a page Hermes drew is told, after the phone's HTMLPreviewBlock
 * prelude: light or dark, and a few of Conduit's colors as CSS variables
 * (`--foreground`, `--muted-foreground`, `--accent`, `--border`, `--card`),
 * on a transparent background in a message. A page can follow
 * `prefers-color-scheme`, or use the variables to match Conduit.
 *
 * GenUI boards read Hermes Desktop's names for the same colors (`--ui-accent`
 * and the rest, hermes-genui#105), so those are given too, pointing at ours:
 * a board drawn here takes Conduit's colors rather than its fallbacks.
 *
 * The chat asks for a page with its look in the address's query; the main
 * process adds the prelude when it serves the page, so a theme or accent
 * change draws the page again, as on the phone.
 */

export type PageTheme = {
  light: boolean
  foreground: string
  mutedForeground: string
  accent: string
  border: string
  card: string
  /** Behind a page shown on its own (full screen, a viewer); a page in a message is transparent. */
  background: string
}

const COLORS = ['foreground', 'mutedForeground', 'accent', 'border', 'card', 'background'] as const

/** The variables a page is given, by the theme's color each holds. */
const VARIABLES: [string, (typeof COLORS)[number]][] = [
  ['--foreground', 'foreground'],
  ['--muted-foreground', 'mutedForeground'],
  ['--accent', 'accent'],
  ['--border', 'border'],
  ['--card', 'card']
]

/** Hermes Desktop's names (read by GenUI's boards) for the same colors. */
const HERMES_NAMES: Record<string, string> = {
  '--muted-foreground': '--ui-text-tertiary',
  '--accent': '--ui-accent',
  '--border': '--ui-stroke-tertiary',
  '--card': '--ui-bg-card'
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI Variable','Segoe UI',system-ui,sans-serif"

/** A color as getComputedStyle gives a variable: a hex or an rgb()/rgba(), nothing that could close the style. */
export function pageColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const color = value.trim()
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return color
  if (/^rgba?\(\s*[0-9.%\s,/]+\)$/i.test(color)) return color
  return null
}

/** The page's address with the look it's drawn in, `inline` for a page in a message. */
export function themedPageUrl(url: string, theme: PageTheme | null, inline: boolean): string {
  if (!theme) return url
  const query = new URLSearchParams({ scheme: theme.light ? 'light' : 'dark', inline: inline ? '1' : '0' })
  for (const name of COLORS) {
    const color = pageColor(theme[name])
    if (color) query.set(name, color)
  }
  const hash = url.indexOf('#')
  const base = (hash < 0 ? url : url.slice(0, hash)).split('?')[0]!
  return `${base}?${query}${hash < 0 ? '' : url.slice(hash)}`
}

/** The style the page's own goes after, from a themed address's query; empty when the address has no look. */
export function pagePrelude(query: URLSearchParams): string {
  const scheme = query.get('scheme')
  if (scheme !== 'light' && scheme !== 'dark') return ''
  const color = (name: (typeof COLORS)[number]) => pageColor(query.get(name))
  const variables = [`color-scheme:${scheme}`]
  for (const [name, key] of VARIABLES) {
    const value = color(key)
    if (!value) continue
    variables.push(`${name}:${value}`)
    if (HERMES_NAMES[name]) variables.push(`${HERMES_NAMES[name]}:var(${name})`)
  }
  const background = query.get('inline') === '1' ? 'transparent' : (color('background') ?? (scheme === 'light' ? '#ffffff' : '#000000'))
  const text = color('foreground') ? 'color:var(--foreground);' : ''
  return (
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<style>:root{${variables.join(';')}}html,body{margin:0;padding:0;background:${background};${text}font-family:${FONT}}</style>`
  )
}

/** The prelude placed as the phone places it: inside `<head>`, else `<html>`, else after the doctype, else first, so the page's own styles win. */
export function withPrelude(html: string, prelude: string): string {
  if (!prelude) return html
  const at = openingTagEnd(html, 'head') ?? openingTagEnd(html, 'html') ?? doctypeEnd(html) ?? 0
  return html.slice(0, at) + prelude + html.slice(at)
}

function openingTagEnd(html: string, tag: string): number | null {
  const match = new RegExp(`<${tag}(?=[\\s>/])[^>]*>`, 'i').exec(html)
  return match ? match.index + match[0].length : null
}

function doctypeEnd(html: string): number | null {
  const match = /^\s*<!doctype[^>]*>/i.exec(html)
  return match ? match[0].length : null
}
