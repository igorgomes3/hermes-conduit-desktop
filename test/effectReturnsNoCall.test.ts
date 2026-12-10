import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// An effect written `useEffect(() => window.conduit.x(...), deps)` hands React whatever x returns as its clean-up.
// The app's bridge returns nothing for a send, but the demo's stand-in answers a promise, and React then calls that
// promise when the effect re-runs: "destroy is not a function", which turned main's Website demo red once the
// demo's counts changed just after midnight UTC. Only `onX` members return an unsubscribe meant as a clean-up.
const ROOT = join(__dirname, '..', 'src', 'renderer', 'src')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

// The calls an effect hands back, read from the syntax tree: an arrow whose body is `window.conduit.a.b(...)` (in
// parentheses or not), or whose block returns one, after a guard too, not inside a function of its own. The member
// called is the chain's last name.
function bridgeCall(node: ts.Expression | undefined): string | null {
  let at = node
  while (at && ts.isParenthesizedExpression(at)) at = at.expression
  if (!at || !ts.isCallExpression(at)) return null
  const chain = at.expression.getText().replace(/\s+/g, '').replace(/\?\./g, '.')
  return chain.startsWith('window.conduit.') ? chain.slice('window.conduit.'.length) : null
}

export function returnedBridgeCalls(source: string): string[] {
  const file = ts.createSourceFile('effect.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const returns = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node)) {
      const chain = bridgeCall(node.expression)
      if (chain) found.push(chain)
    }
    ts.forEachChild(node, returns)
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /^(React\.)?use(Layout|Insertion)?Effect$/.test(node.expression.getText())) {
      const effect = node.arguments[0]
      if (effect && (ts.isArrowFunction(effect) || ts.isFunctionExpression(effect))) {
        if (ts.isBlock(effect.body)) ts.forEachChild(effect.body, returns)
        else {
          const chain = bridgeCall(effect.body)
          if (chain) found.push(chain)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found.filter(chain => !/^on[A-Z]/.test(chain.split('.').pop()!))
}

describe('effects that call the bridge', () => {
  it('finds the shapes that hand back a call, and lets an onX subscription through (positive control)', () => {
    expect(returnedBridgeCalls('useEffect(() => window.conduit.setWaiting(n), [n])')).toEqual(['setWaiting'])
    expect(returnedBridgeCalls('useEffect(() =>\n    window.conduit.setBadge(n, null),\n  [n])')).toEqual(['setBadge'])
    expect(returnedBridgeCalls('useEffect(() => {\n  return window.conduit.wake.listen(p)\n}, [p])')).toEqual(['wake.listen'])
    expect(returnedBridgeCalls('useEffect(() => {\n  if (ready) return window.conduit.setWaiting(n)\n}, [ready])')).toEqual(['setWaiting'])
    expect(returnedBridgeCalls('useEffect(() => (window.conduit.setBadge(n, null)), [n])')).toEqual(['setBadge'])
    expect(returnedBridgeCalls('useEffect(() => window.conduit.wake.onModels(set), [])')).toEqual([])
    expect(returnedBridgeCalls('useLayoutEffect(function () {\n  return window.conduit.setBadge(n, null)\n}, [n])')).toEqual(['setBadge'])
    expect(returnedBridgeCalls('useEffect(() => {\n  if (!on) return\n  window.conduit.noteWindowCall(true)\n  return () => window.conduit.noteWindowCall(false)\n}, [on])')).toEqual([])
    expect(returnedBridgeCalls('useEffect(() => {\n  window.conduit.setWaiting(n)\n}, [n])')).toEqual([])
  })

  it('return a clean-up only from an onX subscription', () => {
    const bad = files(ROOT).flatMap(path => returnedBridgeCalls(readFileSync(path, 'utf8')).map(chain => `${path.slice(ROOT.length + 1)}: ${chain}`))
    expect(bad).toEqual([])
  })
})
