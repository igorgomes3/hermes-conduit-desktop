/**
 * Hermes Desktop plugins in Conduit (src/renderer/src/plugins): what a plugin
 * may import, where its backend calls may go, and the rows and routes its
 * contributions become.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { catalogKeys, reservedCombos, shortcutFor } from '../src/renderer/src/state/shortcuts'
import { commandFor, comboLabel, comboName, parseCombo, pluginCommands } from '../src/renderer/src/plugins/commands'
import { isDarkColor, isValidTheme, listedThemes, safeValue, themeStyle, themeVariables, type PluginTheme } from '../src/renderer/src/plugins/themes'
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
    // An escaped quote in a class name is not the start of a string.
    expect(topLevelRules(".\\[\\&_svg\\:not\\(\\[class\\*\\=\\'size-\\'\\]\\)\\]\\:size-3 svg:not([class*='size-']) { width: 1px }\n.b { c: d }")).toHaveLength(2)
  })

  it('compiles the classes a plugin uses, inside the plugin surfaces only', async () => {
    const { createCompiler, stylesFor, topLevelRules, SURFACES } = await import('../src/renderer/src/plugins/tailwind')
    // The app bundles Tailwind's theme and reset as text; the test runner hands a stylesheet import nothing, so they are read here.
    const theme = readFileSync(resolve(import.meta.dirname, '../node_modules/tailwindcss/theme.css'), 'utf8')
    const preflight = readFileSync(resolve(import.meta.dirname, '../node_modules/tailwindcss/preflight.css'), 'utf8')
    const css = await stylesFor(['space-y-3', 'flex', 'text-(--ui-text-tertiary)', 'bg-primary', 'not-a-utility'], createCompiler(theme, preflight))
    const scopeAt = css.indexOf(`@scope (${SURFACES}) {`)
    expect(scopeAt).toBeGreaterThan(-1)
    const inside = css.slice(scopeAt)
    expect(inside).toContain('.flex')
    expect(inside).toContain('.space-y-3')
    expect(inside).toContain('var(--ui-text-tertiary)')
    expect(inside).toContain('var(--accent-fill)')
    expect(inside).not.toContain('not-a-utility')
    // Nothing outside the scope can style Conduit's own elements: only at-rules that must stand at the top.
    for (const rule of topLevelRules(css.slice(0, scopeAt))) expect(rule).toMatch(/^(\/\*[^]*?\*\/\s*)?@(property|keyframes)\b/)
    expect(inside).not.toMatch(/:root|:host/)
    // The variables a utility leans on are registered where `@property` is allowed.
    expect(css.slice(0, scopeAt)).toContain('@property --tw-space-y-reverse')
    // No layers: Conduit's rules are in none, and would beat every layered utility.
    expect(css).not.toContain('@layer')
    // The reset comes before the utilities, so a class beats it on order as well as weight.
    expect(inside.indexOf('box-sizing: border-box')).toBeGreaterThan(-1)
    expect(inside.indexOf('box-sizing: border-box')).toBeLessThan(inside.indexOf('.flex'))
    // A surface may carry classes itself (a dialog's panel): each rule is there a second time, for the surface.
    const own = inside.slice(inside.indexOf(':where(:scope) {'))
    expect(own).toMatch(/&:is\(\.flex\) \{\s*display: flex/)
    expect(own).toMatch(/&:is\(\.bg-primary\) \{/)
  })

  it('opens layers up in order and writes each rule again for the surface', async () => {
    const { scopeToSurfaces, withoutLayers } = await import('../src/renderer/src/plugins/tailwind')
    expect(withoutLayers('@layer a, b;\n@layer a { :root, :host { --x: 1 } @layer c { p { m: 0 } } }\n@layer b { .f { d: f } }')).toEqual([':root, :host { --x: 1 }', 'p { m: 0 }', '.f { d: f }'])
    const css = scopeToSurfaces('@layer a { :root, :host { --x: 1 } *, ::before { b: 0 } @media x { .m { n: o } } }\n@layer b { .f { d: f; &:hover { e: g } } }', '.s, .t')
    expect(css).toContain('@scope (.s, .t) {\n:scope { --x: 1 }\n*, ::before { b: 0 }\n@media x { .m { n: o } }\n.f { d: f; &:hover { e: g } }\n:where(:scope) {\n&:is(*, ::before) { b: 0 }\n&:is(.f) { d: f; &:hover { e: g } }\n}\n}')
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

describe('a theme a plugin brings', () => {
  const noir: PluginTheme = {
    name: 'noir',
    label: 'Noir',
    description: 'Ink on paper',
    colors: { background: '#fafafa', foreground: '#111111', primary: '#0055ff', card: '#ffffff', border: '#dddddd' },
    darkColors: { background: '#101010', foreground: '#f0f0f0', primary: '#66aaff', popover: '#1c1c1c', mutedForeground: '#999999' }
  }

  it('is taken only with a name, a label and the three colors it cannot do without', () => {
    expect(isValidTheme(noir)).toBe(true)
    expect(isValidTheme({ ...noir, name: '' })).toBe(false)
    expect(isValidTheme({ ...noir, colors: { background: '#fff', foreground: '#000' } })).toBe(false)
    expect(isValidTheme({ ...noir, darkColors: { background: '#000' } })).toBe(false)
    expect(isValidTheme(null)).toBe(false)
  })

  it('writes no value that could end its declaration or fetch anything', () => {
    for (const value of ['#fff', 'rgb(10 20 30 / 50%)', 'oklch(0.7 0.1 200)', 'color-mix(in srgb, #fff 50%, #000)', "'Inter', system-ui, sans-serif"]) {
      expect(safeValue(value), value).toBe(value)
    }
    for (const value of ['red; } body { display: none', 'url(https://x.test/a.png)', '#fff} @import "x"', 'expression(alert(1))', '\\65 xpression', '<style>', '', 7]) {
      expect(safeValue(value), String(value)).toBeNull()
    }
    expect(isValidTheme({ ...noir, colors: { ...noir.colors, background: 'red; } * { display: none' } })).toBe(false)
    // A bad optional color is left out, and the color it stands in for is used.
    const vars = themeVariables({ ...noir.colors, card: 'url(x)' }, false)
    expect(vars['--composer']).toContain('#fafafa')
    expect(Object.values(vars).join(' ')).not.toContain('url(')
  })

  it('puts each color on the Conduit variable that plays its part', () => {
    const dark = themeVariables(noir.darkColors!, true)
    expect(dark['color-scheme']).toBe('dark')
    expect(dark['--backdrop']).toBe('#101010')
    expect(dark['--text']).toBe('#f0f0f0')
    expect(dark['--text-3']).toBe('#999999')
    expect(dark['--accent']).toBe('#66aaff')
    expect(dark['--accent-fill']).toBe('#66aaff')
    expect(dark['--menu']).toBe('#1c1c1c')
    // The bot's glow stays over the theme's background.
    expect(dark['--canvas']).toContain('var(--glow')
    expect(dark['--canvas']).toContain('#101010')
    const light = themeVariables(noir.colors, false)
    expect(light['color-scheme']).toBe('light')
    expect(light['--line-strong']).toBe('#dddddd')
    // A light primary carries dark ink, a dark one white, when the theme names none.
    expect(themeVariables({ background: '#000', foreground: '#fff', primary: '#ffee88' }, true)['--accent-ink']).toBe('#1a1408')
    expect(themeVariables({ background: '#000', foreground: '#fff', primary: '#102040' }, true)['--accent-ink']).toBe('#ffffff')
  })

  it('follows Light and Dark with two palettes, and looks the same in both with one', () => {
    const two = themeStyle(noir)
    const [darkPart, lightPart] = two.split('@media (prefers-color-scheme: light)')
    expect(darkPart).toContain('--backdrop: #101010;')
    expect(lightPart).toContain('--backdrop: #fafafa;')
    const one = themeStyle({ name: 'ember', label: 'Ember', colors: { background: '#1a0f0a', foreground: '#ffe9d6', primary: '#ff7a33' }, typography: { fontSans: "'Inter', sans-serif", fontMono: 'x; } body {' } })
    const [oneDark, oneLight] = one.split('@media (prefers-color-scheme: light)')
    expect(oneDark).toContain('--backdrop: #1a0f0a;')
    expect(oneLight).toContain('--backdrop: #1a0f0a;')
    // Its background is dark, so it says so in both modes.
    expect(oneLight).toContain('color-scheme: dark;')
    expect(one).toContain("--font: 'Inter', sans-serif;")
    expect(one).not.toContain('--mono')
    expect(isDarkColor('#fafafa')).toBe(false)
    expect(isDarkColor('#1a0f0a')).toBe(true)
  })

  it('lists one theme per name, and keeps the picked one when its plugin is off', () => {
    const from = (pluginId: string, data: unknown) => ({ area: 'themes', pluginId, data })
    const listed = listedThemes([from('a', noir), from('b', { ...noir, label: 'Other Noir' }), from('b', { name: 'broken' }), { area: 'routes', pluginId: 'a', data: noir }], null)
    expect(listed.map(each => [each.theme.label, each.pluginId])).toEqual([['Noir', 'a']])
    const kept: PluginTheme = { name: 'ember', label: 'Ember', colors: { background: '#1a0f0a', foreground: '#ffe9d6', primary: '#ff7a33' } }
    expect(listedThemes([from('a', noir)], kept).map(each => [each.theme.name, each.pluginId])).toEqual([
      ['noir', 'a'],
      ['ember', null]
    ])
    expect(listedThemes([from('a', noir)], noir)).toHaveLength(1)
  })
})

describe('the commands a plugin brings', () => {
  const taken = new Set(['mod+n', 'mod+shift+r', 'mod+k'])
  const bind = (pluginId: string, id: string, defaults: string[], run = () => {}): Contribution => ({
    id: `${pluginId}:${id}`,
    pluginId,
    source: `plugin:${pluginId}`,
    area: 'keybinds',
    data: { id, label: `Do ${id}`, category: 'Plugin', defaults, run }
  })
  const row = (pluginId: string, id: string, data: Record<string, unknown> = {}): Contribution => ({
    id: `${pluginId}:${id}`,
    pluginId,
    source: `plugin:${pluginId}`,
    area: 'palette',
    data: { id, label: `Open ${id}`, run: () => {}, ...data }
  })

  it('reads Hermes’ combos and names them as one key press would', () => {
    expect(parseCombo('mod+shift+r')).toEqual({ mod: true, ctrl: false, alt: false, shift: true, key: 'r' })
    expect(parseCombo('Ctrl+Alt+K')).toEqual({ mod: false, ctrl: true, alt: true, shift: false, key: 'k' })
    expect(parseCombo('mod++')?.key).toBe('+')
    expect(parseCombo('mod+space')?.key).toBe(' ')
    for (const bad of ['mod+', 'mod+a+b', 'shift', '', 'mod+volumeup', 5]) expect(parseCombo(bad), String(bad)).toBeNull()
    // Off a Mac, Ctrl is the command key, so the two are one name; on a Mac they are two keys.
    expect(comboName(parseCombo('ctrl+j')!, false)).toBe('mod+j')
    expect(comboName(parseCombo('mod+j')!, false)).toBe('mod+j')
    expect(comboName(parseCombo('ctrl+j')!, true)).toBe('ctrl+j')
    // A key with no Ctrl, ⌘ or Alt would be typed text: never bound.
    expect(comboName(parseCombo('shift+j')!, false)).toBeNull()
    expect(comboName(parseCombo('j')!, true)).toBeNull()
    expect(comboLabel(parseCombo('mod+shift+r')!, true)).toBe('⇧⌘R')
    expect(comboLabel(parseCombo('mod+shift+r')!, false)).toBe('Ctrl+Shift+R')
    expect(comboLabel(parseCombo('alt+up')!, false)).toBe('Alt+Up')
  })

  it('gives a keybind the first default nobody holds, and none when all are taken', () => {
    const commands = pluginCommands([bind('a', 'refresh', ['mod+shift+r', 'mod+alt+r']), bind('a', 'new', ['mod+n']), bind('b', 'other', ['mod+alt+r', 'j'])], taken, false)
    expect(commands.map(each => [each.key, each.combo && comboName(each.combo, false), each.taken && comboName(each.taken, false)])).toEqual([
      ['a:refresh', 'mod+alt+r', undefined],
      ['a:new', undefined, 'mod+n'],
      ['b:other', undefined, 'mod+alt+r']
    ])
  })

  it('lists a palette row once, with the key of the keybind it names', () => {
    const commands = pluginCommands([row('a', 'page', { action: 'jump', keywords: ['my', 3] }), bind('a', 'jump', ['mod+alt+j']), row('a', 'plain'), row('a', 'broken', { run: 'no' }), bind('b', 'jump', ['mod+alt+j'])], taken, false)
    expect(commands.map(each => [each.key, each.label, each.combo ? comboLabel(each.combo, false) : null])).toEqual([
      ['a:page', 'Open page', 'Ctrl+Alt+J'],
      ['a:plain', 'Open plain', null],
      ['b:jump', 'Do jump', null]
    ])
    expect(commands[0].keywords).toEqual(['my'])
    expect(commands[0].category).toBe('Plugin')
  })

  it('runs the keybind a key press names, and leaves Conduit’s own keys alone', () => {
    const ran: string[] = []
    const all = [bind('a', 'refresh', ['mod+shift+r', 'mod+alt+r'], () => ran.push('refresh')), bind('a', 'new', ['mod+n'], () => ran.push('new'))]
    const press = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods })
    commandFor(press('r', { ctrlKey: true, altKey: true }), all, taken, false)?.()
    expect(ran).toEqual(['refresh'])
    // Conduit's New Chat and Record keep their keys.
    expect(commandFor(press('n', { ctrlKey: true }), all, taken, false)).toBeNull()
    expect(commandFor(press('R', { ctrlKey: true, shiftKey: true }), all, taken, false)).toBeNull()
    // On a Mac the same default is ⌘⌥R, and Ctrl+Alt+R is another key.
    expect(commandFor(press('r', { ctrlKey: true, altKey: true }), all, taken, true)).toBeNull()
    commandFor(press('r', { metaKey: true, altKey: true }), all, taken, true)?.()
    expect(ran).toEqual(['refresh', 'refresh'])
  })

  it('holds every key Conduit answers, shifted too, since its plain keys don’t look at Shift', () => {
    for (const mac of [false, true]) {
      const held = reservedCombos(mac)
      for (const { key } of catalogKeys()) {
        const plain = key.replace(/^shift\+/, '')
        const press = (shiftKey: boolean) => ({ key: plain, ctrlKey: !mac, metaKey: mac, altKey: false, shiftKey })
        for (const shiftKey of [false, true]) {
          if (shortcutFor(press(shiftKey), mac)) expect(held.has(`mod+${shiftKey ? 'shift+' : ''}${plain}`), `${mac ? 'mac' : 'pc'} ${shiftKey ? 'shift+' : ''}${plain}`).toBe(true)
        }
      }
    }
    // So a plugin that wants Ctrl+Shift+F (Conduit's Search, with Shift held) gets its next default.
    const [command] = pluginCommands([bind('a', 'find', ['mod+shift+f', 'mod+alt+f'])], reservedCombos(false), false)
    expect(command.combo && comboLabel(command.combo, false)).toBe('Ctrl+Alt+F')
  })

  it('leaves out a command or a theme whose own `when` says no, or throws', () => {
    const off = { ...bind('a', 'off', ['mod+alt+o']), when: () => false }
    const broken = { ...row('a', 'broken'), when: () => { throw new Error('no') } }
    expect(pluginCommands([off, broken, bind('a', 'on', ['mod+alt+o'])], taken, false).map(each => each.key)).toEqual(['a:on'])
    const press = { key: 'o', ctrlKey: true, metaKey: false, altKey: true, shiftKey: false }
    expect(commandFor(press, [off], taken, false)).toBeNull()
    const theme = { name: 'noir', label: 'Noir', colors: { background: '#000', foreground: '#fff', primary: '#f00' } }
    expect(listedThemes([{ area: 'themes', pluginId: 'a', data: theme, when: () => false }], null)).toEqual([])
  })
})
