/**
 * A saved dashboard whose host changed scheme (http to https, or back) is
 * that dashboard, moved: signing in at the address on the other scheme
 * changes it in its place and never saves a second one beside it (the
 * phone's rule, hermes-conduit issue 4176).
 */

const path = (url: URL) => url.pathname.replace(/\/+$/, '')

/**
 * Whether two addresses are one listener on http and on https: the same host
 * and path, on the same port or each on its scheme's own. Another port on
 * that host may be another Hermes.
 */
export function differsOnlyByScheme(first: string, second: string): boolean {
  let a: URL
  let b: URL
  try {
    a = new URL(first)
    b = new URL(second)
  } catch {
    return false
  }
  const schemes = [a.protocol, b.protocol].sort().join(' ')
  // `port` is empty on a scheme's own port.
  return schemes === 'http: https:' && a.hostname === b.hostname && a.port === b.port && path(a) === path(b)
}

/** The saved address that `url` is on the other scheme, when `url` itself isn't saved. */
export function hostOnOtherScheme(saved: readonly string[], url: string): string | null {
  if (saved.includes(url)) return null
  return saved.find(host => differsOnlyByScheme(host, url)) ?? null
}
