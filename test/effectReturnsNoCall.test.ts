import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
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

// The call an effect hands back: `useEffect(() => window.conduit.a.b(...)` on one line or several, or a block body that
// is only `return window.conduit.a.b(...)`. The member called is the chain's last name.
const RETURNED = /useEffect\(\(\) => (?:\{ return )?window\.conduit\.([\w.]+)\(/g

export function returnedBridgeCalls(source: string): string[] {
  const flat = source.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/=> \{ ?/g, '=> { ')
  return [...flat.matchAll(RETURNED)].map(match => match[1]!).filter(chain => !/^on[A-Z]/.test(chain.split('.').pop()!))
}

describe('effects that call the bridge', () => {
  it('finds the shapes that hand back a call, and lets an onX subscription through (positive control)', () => {
    expect(returnedBridgeCalls('useEffect(() => window.conduit.setWaiting(n), [n])')).toEqual(['setWaiting'])
    expect(returnedBridgeCalls('useEffect(() =>\n    window.conduit.setBadge(n, null),\n  [n])')).toEqual(['setBadge'])
    expect(returnedBridgeCalls('useEffect(() => {\n  return window.conduit.wake.listen(p)\n}, [p])')).toEqual(['wake.listen'])
    expect(returnedBridgeCalls('useEffect(() => window.conduit.wake.onModels(set), [])')).toEqual([])
    expect(returnedBridgeCalls('useEffect(() => {\n  window.conduit.setWaiting(n)\n}, [n])')).toEqual([])
  })

  it('return a clean-up only from an onX subscription', () => {
    const bad = files(ROOT).flatMap(path => returnedBridgeCalls(readFileSync(path, 'utf8')).map(chain => `${path.slice(ROOT.length + 1)}: ${chain}`))
    expect(bad).toEqual([])
  })
})
