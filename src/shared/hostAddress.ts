/**
 * A saved dashboard whose host changed scheme (http to https, or back) is
 * that dashboard, moved: signing in at the address on the other scheme
 * changes it in its place and never saves a second one beside it (the
 * phone's rule, hermes-conduit issue 4176).
 */

const path = (url: URL) => url.pathname.replace(/\/+$/, '')

/** The port a URL names: its own, or its scheme's when none is written. */
const port = (url: URL) => url.port || (url.protocol === 'https:' ? '443' : '80')

/**
 * Whether two addresses are one listener on http and on https: the same host
 * and path, on the same port or each on its scheme's own. Another port on
 * that host may be another Hermes.
 *
 * The ports are compared as the listeners they name, not as the strings `URL`
 * keeps: it drops a port equal to its scheme's own, so `https://foo.lan` keeps
 * none while `http://foo.lan:443` keeps `443`, and the two are still one
 * listener (the phone's `SavedDashboardAddress.differsOnlyByScheme`).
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
  // Each on its scheme's own port is the pair this exists for; an explicit port has to name it.
  const sameListener = (a.port === '' && b.port === '') || port(a) === port(b)
  return schemes === 'http: https:' && a.hostname === b.hostname && sameListener && path(a) === path(b)
}

/** The saved address that `url` is on the other scheme, when `url` itself isn't saved. */
export function hostOnOtherScheme(saved: readonly string[], url: string): string | null {
  if (saved.includes(url)) return null
  return saved.find(host => differsOnlyByScheme(host, url)) ?? null
}
