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

describe('effects that call the bridge', () => {
  it('return a clean-up only from an onX subscription', () => {
    const bad = files(ROOT).flatMap(path =>
      readFileSync(path, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.slice(ROOT.length + 1)}:${i + 1}` }))
        .filter(({ line }) => /useEffect\(\(\) => window\.conduit\.(?!on[A-Z])/.test(line))
        .map(({ at }) => at)
    )
    expect(bad).toEqual([])
  })
})
