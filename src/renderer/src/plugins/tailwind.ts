/**
 * Tailwind's utility classes for what Hermes Desktop plugins draw. Hermes
 * Desktop is built with Tailwind, and a plugin (loaded uncompiled) styles
 * itself with its class names; Conduit has no Tailwind, so the classes a
 * plugin's elements carry are compiled here as they appear, and kept inside
 * the plugin's own surface (`@scope`): Conduit's elements never match them.
 *
 * Loaded only once a plugin is on, since the compiler is not small.
 */
import { compile } from 'tailwindcss'
import bundledTheme from 'tailwindcss/theme.css?raw'

/** Where a plugin draws: its page, and any other place a plugin's piece is mounted. */
export const SURFACES = '.hp-page, .hp-surface'

/**
 * Hermes Desktop's semantic colours (its shadcn names), standing for
 * Conduit's. `inline`, so a utility reads Conduit's variable where it is
 * used and follows the theme and the accent.
 */
const INPUT = `
@layer theme, utilities;
@import "tailwindcss/theme.css" layer(theme);
@layer utilities {
  @tailwind utilities;
}
@theme inline {
  --color-background: var(--menu);
  --color-foreground: var(--text);
  --color-card: var(--surface);
  --color-card-foreground: var(--text);
  --color-popover: var(--menu);
  --color-popover-foreground: var(--text);
  --color-primary: var(--accent-fill);
  --color-primary-foreground: var(--accent-ink);
  --color-secondary: var(--surface-hover);
  --color-secondary-foreground: var(--text);
  --color-muted: var(--surface);
  --color-muted-foreground: var(--text-3);
  --color-accent: var(--surface-hover);
  --color-accent-foreground: var(--text);
  --color-destructive: var(--danger);
  --color-border: var(--line-strong);
  --color-input: var(--line-strong);
  --color-ring: var(--accent);
  --font-sans: var(--font);
  --font-mono: var(--mono);
}
`

/** The top-level rules of a stylesheet, each whole: split at depth 0, with strings and comments stepped over. */
export function topLevelRules(css: string): string[] {
  const rules: string[] = []
  let depth = 0
  let from = 0
  for (let at = 0; at < css.length; at++) {
    const char = css[at]
    if (char === '/' && css[at + 1] === '*') {
      const close = css.indexOf('*/', at + 2)
      at = close < 0 ? css.length : close + 1
    } else if (char === '"' || char === "'") {
      at++
      while (at < css.length && css[at] !== char) at += css[at] === '\\' ? 2 : 1
    } else if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) {
        rules.push(css.slice(from, at + 1).trim())
        from = at + 1
      }
    } else if (char === ';' && depth === 0) {
      rules.push(css.slice(from, at + 1).trim())
      from = at + 1
    }
  }
  const rest = css.slice(from).trim()
  if (rest) rules.push(rest)
  return rules.filter(Boolean)
}

/**
 * Tailwind's output, kept to the plugin surfaces. `@property` and
 * `@keyframes` can only stand at the top, so they stay there: a property's
 * name is Tailwind's own (`--tw-…`), and a keyframes' name (`pulse`, `spin`)
 * is given a prefix here, since Conduit has animations of those names and
 * the later sheet would win everywhere. Everything else goes inside
 * `@scope`, with the theme's variables set on the surface in place of the
 * document.
 */
/** Put before the name of each of Tailwind's keyframes, so none replaces one of Conduit's. */
export const KEYFRAMES_PREFIX = 'hp-tw-'

export function scopeToSurfaces(css: string, surfaces = SURFACES): string {
  const top: string[] = []
  const inside: string[] = []
  const rules = topLevelRules(css)
  const frames = rules.map(rule => /^@keyframes\s+([\w-]+)/.exec(rule)?.[1]).filter((name): name is string => !!name)
  // Where an animation is named: `animation`, `animation-name`, and the theme's `--animate-*` values.
  // The declaration is taken whole, so every name in `animation: pulse 1s, spin 2s` is prefixed, not just the first.
  const declarations = frames.length ? new RegExp(`((?:animation(?:-name)?|--animate-[\\w-]+)\\s*:)([^;{}]*)`, 'g') : null
  const names = frames.length ? new RegExp(`(?<![\\w-])(${frames.join('|')})(?![\\w-])`, 'g') : null
  for (const rule of rules) {
    if (/^@keyframes\b/.test(rule)) top.push(rule.replace(/^@keyframes\s+/, `$&${KEYFRAMES_PREFIX}`))
    else if (/^@(property|font-face)\b/.test(rule) || /^@layer\s+[\w\s,.-]+;$/.test(rule)) top.push(rule)
    else {
      const scoped = rule.replace(/:root,\s*:host/g, ':scope').replace(/(^|[\s,{])(?::root|:host)(?=[\s,{])/g, '$1:scope')
      inside.push(
        declarations && names
          ? scoped.replace(declarations, (_whole, head: string, value: string) => `${head}${value.replace(names, `${KEYFRAMES_PREFIX}$1`)}`)
          : scoped
      )
    }
  }
  return `${top.join('\n')}\n@scope (${surfaces.split(',').map(each => each.trim()).join(', ')}) {\n${inside.join('\n')}\n}\n`
}

type Compiler = { build(candidates: string[]): string }

/** A compiler over Tailwind's default theme (`theme`: the text of tailwindcss/theme.css). */
export function createCompiler(theme: string): Promise<Compiler> {
  return compile(INPUT, { base: '/', loadStylesheet: async id => ({ path: id, base: '/', content: theme }) })
}

let compiler: Promise<Compiler> | null = null

/** The stylesheet for these class names, scoped to the plugin surfaces. */
export async function stylesFor(classes: Iterable<string>, using?: Promise<Compiler>): Promise<string> {
  const built = using ?? (compiler ??= createCompiler(bundledTheme))
  return scopeToSurfaces((await built).build([...classes]))
}

const seen = new Set<string>()
let sheet: HTMLStyleElement | null = null
let observer: MutationObserver | null = null
let pending = false

function collect(root: ParentNode): boolean {
  let grew = false
  const take = (element: Element) => {
    for (const name of element.classList) {
      if (!seen.has(name)) {
        seen.add(name)
        grew = true
      }
    }
  }
  for (const surface of root.querySelectorAll(SURFACES)) {
    take(surface)
    for (const element of surface.querySelectorAll('[class]')) take(element)
  }
  return grew
}

function schedule(): void {
  if (pending) return
  pending = true
  queueMicrotask(() => {
    pending = false
    if (!collect(document)) return
    void stylesFor(seen).then(
      css => {
        if (!sheet) {
          sheet = document.createElement('style')
          sheet.dataset.hermesPlugins = 'tailwind'
          document.head.append(sheet)
        }
        sheet.textContent = css
      },
      error => console.error('[plugins] Tailwind could not build the plugin styles', error)
    )
  })
}

/** Starts styling what plugins draw. Called once a plugin is on; calling it again does nothing. */
export function startPluginStyles(): void {
  if (observer || typeof document === 'undefined') return
  observer = new MutationObserver(schedule)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  schedule()
}

/** Stops, and drops the styles: the last plugin was turned off. */
export function stopPluginStyles(): void {
  observer?.disconnect()
  observer = null
  sheet?.remove()
  sheet = null
  seen.clear()
}
