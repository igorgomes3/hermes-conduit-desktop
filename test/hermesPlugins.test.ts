/**
 * Hermes Desktop plugins in Conduit (src/renderer/src/plugins): what a plugin
 * may import, where its backend calls may go, and the rows and routes its
 * contributions become.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { codeOnly, findImports, namedImports, rewriteImports } from '../src/renderer/src/plugins/imports'
import { askUntil, pluginBackendPath, pluginNavItems, routeFor, type Contribution } from '../src/renderer/src/plugins/contributions'

const MAP = { '@hermes/plugin-sdk': 'blob:kit', react: 'blob:react', 'react/jsx-runtime': 'blob:jsx', 'react/jsx-dev-runtime': 'blob:jsxdev' }

describe('a plugin’s imports', () => {
  it('finds static, bare and dynamic imports in code', () => {
    const source = `import { host, Button as B } from '@hermes/plugin-sdk'\nimport 'react'\nconst m = await import("react/jsx-runtime")`
    expect(findImports(source).map(each => each.specifier)).toEqual(['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'])
    expect(namedImports(source, '@hermes/plugin-sdk')).toEqual(['host', 'Button'])
  })

  it('reads nothing from strings, templates, comments or regex literals', () => {
    const source = [
      `const label = 'Copy keys from "elsewhere"'`,
      `// import 'fs'`,
      `/* from 'child_process' */`,
      'const t = `import("https://x.test/a.js") ${ok} from \'y\'`',
      `const re = /from '([^']+)'/g`,
      `import { jsx } from 'react/jsx-runtime'`
    ].join('\n')
    expect(findImports(source).map(each => each.specifier)).toEqual(['react/jsx-runtime'])
    expect(codeOnly(source).length).toBe(source.length)
  })

  it('still reads an import inside a template’s interpolation', () => {
    const source = 'const t = `a ${await import("https://x.test/a.js")} b`'
    expect(findImports(source).map(each => each.specifier)).toEqual(['https://x.test/a.js'])
    expect(() => rewriteImports(source, MAP)).toThrow('unsupported import "https://x.test/a.js"')
  })

  it('rewrites the allowed specifiers and leaves the same words in strings alone', () => {
    const source = `import { jsx } from 'react/jsx-runtime'\nimport * as sdk from "@hermes/plugin-sdk"\nconst note = "from 'react'"`
    expect(rewriteImports(source, MAP)).toBe(`import { jsx } from 'blob:jsx'\nimport * as sdk from "blob:kit"\nconst note = "from 'react'"`)
  })

  it('refuses anything else: a URL, a Node module, the app’s own files', () => {
    for (const specifier of ['https://evil.test/x.js', 'node:fs', '../state/gateway', 'electron']) {
      expect(() => rewriteImports(`import x from '${specifier}'`, MAP)).toThrow(`unsupported import "${specifier}"`)
    }
  })
})

describe('a plugin’s backend calls', () => {
  it('stay under its own routes', () => {
    expect(pluginBackendPath('memory-wiki', '/subjects?q=a%20b&limit=5')).toBe('/api/plugins/memory-wiki/subjects?q=a%20b&limit=5')
    expect(pluginBackendPath('memory-wiki', 'days')).toBe('/api/plugins/memory-wiki/days')
    expect(pluginBackendPath('memory-wiki', '/')).toBe('/api/plugins/memory-wiki')
  })

  it('refuse a path that climbs out, however it is written', () => {
    for (const path of ['/../conduit_push/self/update', '/a/%2e%2e/b', '/a/..%2Fb', '/a%5C..%5Cb', '/%zz']) {
      expect(() => pluginBackendPath('memory-wiki', path), path).toThrow()
    }
    expect(() => pluginBackendPath('../x', '/a')).toThrow()
  })
})

describe('what a plugin contributes', () => {
  const item = (id: string, area: string, data: unknown, extra: Partial<Contribution> = {}): Contribution => ({ id, pluginId: id.split(':')[0], source: 'plugin:x', area, data, ...extra })

  it('a sidebar row becomes a rail button, in the plugin’s order', () => {
    const all = [
      item('b:nav', 'sidebar.nav', { path: '/b', label: 'Bee', codicon: 'bug' }, { order: 2 }),
      item('a:nav', 'sidebar.nav', { path: '/a', label: '' }, { order: 1 }),
      item('c:nav', 'sidebar.nav', { path: 'no-slash', label: 'C' }),
      item('d:nav', 'sidebar.nav', { path: '/d', label: 'D' }, { when: () => false }),
      item('e:nav', 'sidebar.nav', { path: '/e', label: 'E' }, { when: () => { throw new Error('x') } })
    ]
    expect(pluginNavItems(all)).toEqual([
      { id: 'a:nav', path: '/a', label: 'a', codicon: '' },
      { id: 'b:nav', path: '/b', label: 'Bee', codicon: 'bug' }
    ])
  })

  it('a path opens its own route, or the longest one it sits under', () => {
    const all = [item('w:page', 'routes', { path: '/wiki' }), item('w:deep', 'routes', { path: '/wiki/days' }), item('s:page', 'routes', { path: '/security' })]
    expect(routeFor(all, '/wiki')?.id).toBe('w:page')
    expect(routeFor(all, '/wiki/days/2026-12-08')?.id).toBe('w:deep')
    expect(routeFor(all, '/wikipedia')).toBeNull()
    expect(routeFor(all, '/settings')).toBeNull()
  })
})

describe('Tailwind for what plugins draw', () => {
  it('splits a stylesheet into its top-level rules', async () => {
    const { topLevelRules } = await import('../src/renderer/src/plugins/tailwind')
    expect(topLevelRules('@layer a, b;\n@property --x { syntax: "*"; inherits: false }\n.a { color: red; .b { c: "}" } }\n/* } */ @media x { .c { d: e } }')).toEqual([
      '@layer a, b;',
      '@property --x { syntax: "*"; inherits: false }',
      '.a { color: red; .b { c: "}" } }',
      '/* } */ @media x { .c { d: e } }'
    ])
  })

  it('compiles the classes a plugin uses, inside the plugin surfaces only', async () => {
    const { createCompiler, stylesFor, topLevelRules } = await import('../src/renderer/src/plugins/tailwind')
    // The app bundles Tailwind's theme as text; the test runner hands a stylesheet import nothing, so it is read here.
    const theme = readFileSync(resolve(import.meta.dirname, '../node_modules/tailwindcss/theme.css'), 'utf8')
    const css = await stylesFor(['space-y-3', 'flex', 'text-(--ui-text-tertiary)', 'bg-primary', 'not-a-utility'], createCompiler(theme))
    const scopeAt = css.indexOf('@scope (.hp-page, .hp-surface) {')
    expect(scopeAt).toBeGreaterThan(-1)
    const inside = css.slice(scopeAt)
    expect(inside).toContain('.flex')
    expect(inside).toContain('.space-y-3')
    expect(inside).toContain('var(--ui-text-tertiary)')
    expect(inside).toContain('var(--accent-fill)')
    expect(inside).not.toContain('not-a-utility')
    // Nothing outside the scope can style Conduit's own elements: only at-rules that must stand at the top.
    for (const rule of topLevelRules(css.slice(0, scopeAt))) expect(rule).toMatch(/^(\/\*[^]*?\*\/\s*)?@(property|keyframes|layer)\b/)
    expect(inside).not.toMatch(/:root|:host/)
    // The variables a utility leans on are registered where `@property` is allowed.
    expect(css.slice(0, scopeAt)).toContain('@property --tw-space-y-reverse')
  })

  it("names Tailwind's keyframes its own way, so Conduit's pulse keeps its own", async () => {
    const { createCompiler, stylesFor } = await import('../src/renderer/src/plugins/tailwind')
    const theme = readFileSync(resolve(import.meta.dirname, '../node_modules/tailwindcss/theme.css'), 'utf8')
    const css = await stylesFor(['animate-pulse', 'animate-spin', 'animate-[pulse_1s_infinite]', '[animation-name:pulse]', '[animation:pulse_1s,spin_2s]'], createCompiler(theme))
    expect(css).toContain('@keyframes hp-tw-pulse')
    expect(css).toContain('@keyframes hp-tw-spin')
    expect(css).not.toMatch(/@keyframes (pulse|spin)\b/)
    // Every place an animation is named points at the renamed one.
    expect(css).toMatch(/--animate-pulse:\s*hp-tw-pulse\b/)
    expect(css).toMatch(/animation:\s*hp-tw-pulse 1s infinite/)
    expect(css).toMatch(/animation-name:\s*hp-tw-pulse\b/)
    // A declaration may name more than one keyframe: the second is prefixed too.
    expect(css).toMatch(/animation:\s*hp-tw-pulse 1s,\s*hp-tw-spin 2s/)
    expect(css).not.toMatch(/(?:animation|animation-name|--animate-[\w-]+):[^;{}]*?(?<![\w-])(pulse|spin)\b/)
  })
})

describe('asking again for the list', () => {
  it('asks again only after the last ask settled, and stops once there is an answer', async () => {
    vi.useFakeTimers()
    try {
      let answered = false
      const settle: Array<() => void> = []
      const ask = vi.fn(() => new Promise<void>(resolve => settle.push(resolve)))
      const stop = askUntil(ask, () => answered, 5000)
      await vi.advanceTimersByTimeAsync(5000)
      expect(ask).toHaveBeenCalledTimes(1)
      // A slow ask is left alone however long it takes.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(ask).toHaveBeenCalledTimes(1)
      settle[0]()
      await vi.advanceTimersByTimeAsync(5000)
      expect(ask).toHaveBeenCalledTimes(2)
      answered = true
      settle[1]()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(ask).toHaveBeenCalledTimes(2)
      stop()
      // A failed ask is asked again; a stop ends it.
      const failing = vi.fn(() => Promise.reject(new Error('timeout')))
      const stopFailing = askUntil(failing, () => false, 5000)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(failing).toHaveBeenCalledTimes(2)
      stopFailing()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(failing).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
