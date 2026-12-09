/**
 * A Hermes Desktop plugin's imports: the three specifiers Hermes lets a
 * plugin name (`@hermes/plugin-sdk`, `react`, `react/jsx-runtime`), found in
 * its code and never in its strings or comments, as Hermes Desktop's own
 * loader reads them (apps/desktop/src/contrib/runtime-loader.ts).
 */

export const ALLOWED_SPECIFIERS = ['@hermes/plugin-sdk', 'react', 'react/jsx-runtime', 'react/jsx-dev-runtime'] as const

export interface FoundImport {
  specifier: string
  /** Where the specifier's text stands in the source, quotes left out. */
  start: number
  end: number
}

const KEYWORDS_BEFORE_REGEX = /(?:^|[^\w$.])(?:await|case|delete|do|else|in|instanceof|new|of|return|throw|typeof|void|yield)$/

/** Whether the `/` at `slash` opens a regex literal: what stands before it can't end a value. */
function opensRegex(source: string, slash: number): boolean {
  let at = slash - 1
  while (at >= 0 && /\s/.test(source[at])) at--
  if (at < 0) return true
  const before = source[at]
  if (before === '+' || before === '-') return source[at - 1] !== before
  if (before === ')' || before === ']' || before === "'" || before === '"' || before === '`') return false
  if (before === '}') return true
  if (/[\w$]/.test(before)) return KEYWORDS_BEFORE_REGEX.test(source.slice(Math.max(0, at - 12), at + 1))
  return true
}

/**
 * `source` with every string, template text, comment and regex blanked to
 * spaces (a template's `${…}` stays, being code), so a pattern run over the
 * result only ever matches code and its offsets are the source's own.
 */
export function codeOnly(source: string): string {
  const out = source.split('')
  const blank = (from: number, to: number) => {
    for (let at = from; at < to; at++) if (out[at] !== '\n') out[at] = ' '
  }
  /** Depth of `{` inside each open template's `${`, innermost last. */
  const templates: number[] = []
  let at = 0
  const quoted = (quote: string) => {
    const from = at
    at++
    while (at < source.length && source[at] !== quote && source[at] !== '\n') at += source[at] === '\\' ? 2 : 1
    at++
    blank(from + 1, Math.min(at, source.length) - 1)
  }
  const template = () => {
    // `at` stands just past a backtick or a `}` that closed an interpolation.
    const from = at
    while (at < source.length) {
      if (source[at] === '\\') at += 2
      else if (source[at] === '`') {
        blank(from, at)
        at++
        return
      } else if (source[at] === '$' && source[at + 1] === '{') {
        blank(from, at)
        at += 2
        templates.push(0)
        return
      } else at++
    }
    blank(from, source.length)
  }
  while (at < source.length) {
    const char = source[at]
    const next = source[at + 1]
    if (char === '/' && next === '/') {
      const from = at
      while (at < source.length && source[at] !== '\n') at++
      blank(from, at)
    } else if (char === '/' && next === '*') {
      const from = at
      const close = source.indexOf('*/', at + 2)
      at = close < 0 ? source.length : close + 2
      blank(from, at)
    } else if (char === "'" || char === '"') quoted(char)
    else if (char === '`') {
      at++
      template()
    } else if (char === '{' && templates.length) {
      templates[templates.length - 1]++
      at++
    } else if (char === '}' && templates.length) {
      if (templates[templates.length - 1] === 0) {
        templates.pop()
        at++
        template()
      } else {
        templates[templates.length - 1]--
        at++
      }
    } else if (char === '/' && opensRegex(source, at)) {
      const from = at
      at++
      let inClass = false
      while (at < source.length && source[at] !== '\n' && (inClass || source[at] !== '/')) {
        if (source[at] === '\\') at++
        else if (source[at] === '[') inClass = true
        else if (source[at] === ']') inClass = false
        at++
      }
      at++
      blank(from, Math.min(at, source.length))
    } else at++
  }
  return out.join('')
}

/** Every import the code makes: `from '…'`, a bare `import '…'` and `import('…')`. */
export function findImports(source: string): FoundImport[] {
  const code = codeOnly(source)
  const found: FoundImport[] = []
  // The quotes survive the blanking and the text between them doesn't, so the
  // specifier is read back from the source at the same offsets.
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])( *)\1/g
  for (let match = pattern.exec(code); match; match = pattern.exec(code)) {
    const end = match.index + match[0].length - 1
    const start = end - match[2].length
    found.push({ specifier: source.slice(start, end), start, end })
  }
  return found
}

/** The names a plugin takes from `specifier` by name (`import { a, b as c }`), so a kit that lacks one can stand a stub in. */
export function namedImports(source: string, specifier: string): string[] {
  const code = codeOnly(source)
  const names = new Set<string>()
  const pattern = /\bimport\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])( *)\2/g
  for (let match = pattern.exec(code); match; match = pattern.exec(code)) {
    const end = match.index + match[0].length - 1
    if (source.slice(end - match[3].length, end) !== specifier) continue
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]?.trim()
      if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name)
    }
  }
  return [...names]
}

/**
 * The source with each allowed specifier replaced by its address in `map`.
 * Throws, naming the specifier, for an import of anything else, so a plugin
 * doesn't import a second stage from a URL or the app's own modules. It is a
 * tripwire for honest plugins, as in Hermes Desktop, and no sandbox: code
 * that is on can still build a module of its own and import that.
 */
export function rewriteImports(source: string, map: Readonly<Record<string, string>>): string {
  const found = findImports(source)
  let out = ''
  let from = 0
  for (const item of found) {
    const to = map[item.specifier]
    if (!to || !(ALLOWED_SPECIFIERS as readonly string[]).includes(item.specifier)) {
      throw new Error(`unsupported import "${item.specifier}"`)
    }
    out += source.slice(from, item.start) + to
    from = item.end
  }
  return out + source.slice(from)
}
