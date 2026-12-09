import { describe, expect, it, vi } from 'vitest'
import { Connection } from '../src/main/connection'
import type { Fetch } from '../src/main/auth'
import { createHostList } from '../src/main/hosts'
import type { WebSocketLike } from '../src/vendor/hermes-shared/json-rpc-gateway'
import { copyHostData, finishHostMove, followHostMove, undoHostCopy } from '../src/renderer/src/state/hostData'
import { DraftStore, draftStoreKey } from '../src/renderer/src/state/composerDrafts'
import { differsOnlyByScheme, hostOnOtherScheme } from '../src/shared/hostAddress'

class FakeSocket extends EventTarget {
  readyState = 0
  constructor(readonly url: string) {
    super()
    setTimeout(() => {
      this.readyState = 1
      this.dispatchEvent(new Event('open'))
      this.dispatchEvent(
        Object.assign(new Event('message'), { data: JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } }) })
      )
    }, 0)
  }
  send() {}
  close() {
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1000 }))
  }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
/** The connection's state, once it has settled: a fixed wait is a race under load. */
const opened = (connection: { current(): { phase?: string; url?: string } | null }, url: string) =>
  vi.waitFor(() => expect(connection.current()).toMatchObject({ phase: 'open', url }), { timeout: 5_000, interval: 20 })

function harness({ replace }: { replace?: boolean } = {}) {
  const logins: string[] = []
  const sentHeaders: Headers[] = []
  const fetchImpl: Fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    sentHeaders.push(new Headers(init.headers))
    if (url.pathname === '/auth/password-login') {
      const body = JSON.parse(String(init.body)) as { password: string }
      logins.push(`${url.origin} ${body.password}`)
      if (body.password === 'wrong') return json({ detail: 'Invalid credentials' }, 401)
      return json({ ok: true }, 200, { 'Set-Cookie': 'hermes_session=s; Path=/' })
    }
    if (url.pathname === '/api/auth/ws-ticket') return json({ ticket: 'T' })
    return json({ detail: 'Not Found' }, 404)
  }
  const sockets: FakeSocket[] = []
  const hostList = createHostList(() => undefined, { hosts: [], active: null })
  // A store from before `replace` (every store in the app has one): a sign-in at the other scheme
  // saves a host beside the old one.
  if (replace === false) delete hostList.replace
  const connection = new Connection({
    fetch: fetchImpl,
    store: hostList,
    createSocket: url => {
      const socket = new FakeSocket(url)
      sockets.push(socket)
      return socket as unknown as WebSocketLike
    },
    onStatus: () => undefined,
    onEvent: () => undefined,
    onRequests: () => undefined,
    setTimeout: () => undefined,
    clearTimeout: () => undefined
  })
  return { connection, hostList, logins, sockets, sentHeaders }
}

describe('A host that changed scheme', () => {
  it('signs in again in its place at the https address, never as a second host', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })
    h.hostList.setCombined!('http://foo.lan:9119', true)
    h.hostList.rename!('http://foo.lan:9119', 'Foo')
    await h.connection.signIn({ url: 'https://bar.example', method: 'password', username: 'eric', password: 'pw' })

    const result = await h.connection.signIn({ url: 'https://foo.lan:9119/', method: 'password', username: 'eric', password: 'pw2' })

    expect(result).toEqual({ ok: true, movedFrom: 'http://foo.lan:9119' })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['https://foo.lan:9119', 'https://bar.example'])
    expect(h.hostList.list!()[0]).toMatchObject({ combined: true, name: 'Foo' })
    expect(h.hostList.load()).toMatchObject({ url: 'https://foo.lan:9119', password: 'pw2' })
    await opened(h.connection, 'https://foo.lan:9119')
  })

  it('leaves the saved host as it was when the sign-in fails', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })
    const result = await h.connection.signIn({ url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'wrong' })
    expect(result.ok).toBe(false)
    expect(h.hostList.list!().map(host => host.url)).toEqual(['http://foo.lan:9119'])
    expect(h.hostList.load()).toMatchObject({ url: 'http://foo.lan:9119', password: 'pw' })
  })

  it('refuses Edit Connection on another host to that address', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })
    await h.connection.signIn({ url: 'https://bar.example', method: 'password', username: 'eric', password: 'pw' })
    const result = await h.connection.editHost('https://bar.example', { url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })
    expect(result).toMatchObject({ ok: false, savedAs: 'http://foo.lan:9119' })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['http://foo.lan:9119', 'https://bar.example'])
    // The host itself moves there.
    expect(await h.connection.editHost('http://foo.lan:9119', { url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })).toEqual({ ok: true, url: 'https://foo.lan:9119' })
  })

  it('keeps another port, and an address saved on both schemes, as hosts of their own', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })
    expect(await h.connection.signIn({ url: 'https://foo.lan:8443', method: 'password', username: 'eric', password: 'pw' })).toEqual({ ok: true })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['http://foo.lan:9119', 'https://foo.lan:8443'])

    expect(differsOnlyByScheme('https://foo.lan', 'http://foo.lan/')).toBe(true)
    expect(differsOnlyByScheme('https://foo.lan/hermes', 'http://foo.lan/hermes')).toBe(true)
    expect(differsOnlyByScheme('https://foo.lan', 'http://foo.lan:9119')).toBe(false)
    expect(differsOnlyByScheme('https://foo.lan/a', 'http://foo.lan/b')).toBe(false)
    expect(differsOnlyByScheme('https://foo.lan', 'https://foo.lan')).toBe(false)
    // An explicit port that names the other scheme's own is that listener, though `URL` drops the port from one side.
    expect(differsOnlyByScheme('http://foo.lan:443', 'https://foo.lan')).toBe(true)
    expect(differsOnlyByScheme('https://foo.lan:80', 'http://foo.lan')).toBe(true)
    expect(differsOnlyByScheme('http://foo.lan:8443', 'https://foo.lan')).toBe(false)
    // Both already saved (a build before this): neither is the other's.
    expect(hostOnOtherScheme(['http://foo.lan', 'https://foo.lan'], 'https://foo.lan')).toBeNull()
    expect(hostOnOtherScheme(['http://foo.lan'], 'https://foo.lan')).toBe('http://foo.lan')
  })

  it('reports no move from a store that saves the host beside the one it came from', async () => {
    const h = harness({ replace: false })
    await h.connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })

    const result = await h.connection.signIn({ url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'pw2' })

    // Both are saved: nothing moved, so the window keeps what it holds for the old address there.
    expect(result).toEqual({ ok: true })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['http://foo.lan:9119', 'https://foo.lan:9119'])
    expect(h.hostList.get!('http://foo.lan:9119')).toMatchObject({ password: 'pw' })
  })

  it('revokes the sign-in it displaced where the host answers now, not at the address it left', async () => {
    const grant = { access_token: 'a', refresh_token: 'old-refresh', expires_at: 1, provider: 'self-hosted' }
    const hostList = createHostList(() => undefined, { hosts: [{ url: 'http://foo.lan:9119', method: 'oidc', oidc: grant }], active: 'http://foo.lan:9119' })
    const revokes: string[] = []
    const fetchImpl: Fetch = async input => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/password-login') return json({ ok: true }, 200, { 'Set-Cookie': 'hermes_session=s; Path=/' })
      if (url.pathname === '/api/auth/ws-ticket') return json({ ticket: 'T' })
      if (url.pathname === '/auth/logout') {
        revokes.push(url.origin)
        return new Response(null, { status: 302, headers: { Location: '/login' } })
      }
      return json({ detail: 'Not Found' }, 404)
    }
    const connection = new Connection({
      fetch: fetchImpl,
      store: hostList,
      createSocket: url => new FakeSocket(url) as unknown as WebSocketLike,
      onStatus: () => undefined,
      onEvent: () => undefined,
      onRequests: () => undefined,
      setTimeout: () => undefined,
      clearTimeout: () => undefined
    })

    const result = await connection.signIn({ url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })

    expect(result).toEqual({ ok: true, movedFrom: 'http://foo.lan:9119' })
    // The http address often no longer answers on a scheme move: the grant goes at the one that does.
    await vi.waitFor(() => expect(revokes).toEqual(['https://foo.lan:9119']), { timeout: 5_000, interval: 20 })
  })

  it('leaves the displaced sign-in alone when the store saves beside instead of replacing', async () => {
    const grant = { access_token: 'a', refresh_token: 'old-refresh', expires_at: 1, provider: 'self-hosted' }
    const hostList = createHostList(() => undefined, { hosts: [{ url: 'http://foo.lan:9119', method: 'oidc', oidc: grant }], active: 'http://foo.lan:9119' })
    delete hostList.replace
    const revokes: string[] = []
    const fetchImpl: Fetch = async input => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/password-login') return json({ ok: true }, 200, { 'Set-Cookie': 'hermes_session=s; Path=/' })
      if (url.pathname === '/api/auth/ws-ticket') return json({ ticket: 'T' })
      if (url.pathname === '/auth/logout') {
        revokes.push(url.origin)
        return new Response(null, { status: 302, headers: { Location: '/login' } })
      }
      return json({ detail: 'Not Found' }, 404)
    }
    const connection = new Connection({
      fetch: fetchImpl,
      store: hostList,
      createSocket: url => new FakeSocket(url) as unknown as WebSocketLike,
      onStatus: () => undefined,
      onEvent: () => undefined,
      onRequests: () => undefined,
      setTimeout: () => undefined,
      clearTimeout: () => undefined
    })

    const result = await connection.signIn({ url: 'https://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })

    // The old host is still saved and still answers: nothing of it was displaced, so its sign-in stays.
    expect(result).toEqual({ ok: true })
    expect(hostList.list!().map(host => host.url)).toEqual(['http://foo.lan:9119', 'https://foo.lan:9119'])
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(revokes).toEqual([])
  })

  it('keeps the address that answers for the revoke when the move ends on plain http', async () => {
    const grant = { access_token: 'a', refresh_token: 'old-refresh', expires_at: 1, provider: 'self-hosted' }
    const hostList = createHostList(() => undefined, { hosts: [{ url: 'https://foo.lan:9119', method: 'oidc', oidc: grant }], active: 'https://foo.lan:9119' })
    const revokes: string[] = []
    const fetchImpl: Fetch = async input => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/password-login') return json({ ok: true }, 200, { 'Set-Cookie': 'hermes_session=s; Path=/' })
      if (url.pathname === '/api/auth/ws-ticket') return json({ ticket: 'T' })
      if (url.pathname === '/auth/logout') {
        revokes.push(url.origin)
        return new Response(null, { status: 302, headers: { Location: '/login' } })
      }
      return json({ detail: 'Not Found' }, 404)
    }
    const connection = new Connection({
      fetch: fetchImpl,
      store: hostList,
      createSocket: url => new FakeSocket(url) as unknown as WebSocketLike,
      onStatus: () => undefined,
      onEvent: () => undefined,
      onRequests: () => undefined,
      setTimeout: () => undefined,
      clearTimeout: () => undefined
    })

    const result = await connection.signIn({ url: 'http://foo.lan:9119', method: 'password', username: 'eric', password: 'pw' })

    expect(result).toEqual({ ok: true, movedFrom: 'https://foo.lan:9119' })
    // `revokeOidc` only reaches https or this computer, so a move to plain http keeps the old address.
    await vi.waitFor(() => expect(revokes).toEqual(['https://foo.lan:9119']), { timeout: 5_000, interval: 20 })
  })

  it('moves a host saved with the other scheme’s own port written out', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'http://foo.lan:443', method: 'password', username: 'eric', password: 'pw' })
    h.hostList.rename!('http://foo.lan:443', 'Foo')

    const result = await h.connection.signIn({ url: 'https://foo.lan', method: 'password', username: 'eric', password: 'pw2' })

    expect(result).toEqual({ ok: true, movedFrom: 'http://foo.lan:443' })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['https://foo.lan'])
    expect(h.hostList.list!()[0]).toMatchObject({ name: 'Foo' })
    await opened(h.connection, 'https://foo.lan')
  })
})

describe('Edit Connection', () => {
  it('moves the open host to its new address in its place, keeping its group', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'https://a.example', method: 'password', username: 'eric', password: 'pw' })
    await h.connection.signIn({ url: 'https://b.example', method: 'password', username: 'eric', password: 'pw' })
    h.hostList.setCombined!('https://b.example', true)
    const result = await h.connection.editHost('https://b.example', { url: 'https://c.example/', method: 'password', username: 'eric', password: 'pw2' })
    expect(result).toEqual({ ok: true, url: 'https://c.example' })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['https://a.example', 'https://c.example'])
    expect(h.hostList.list!()[1]).toMatchObject({ combined: true })
    expect(h.hostList.load()).toMatchObject({ url: 'https://c.example', password: 'pw2' })
    await opened(h.connection, 'https://c.example')
    expect(h.connection.current()).toMatchObject({ phase: 'open', url: 'https://c.example' })
  })

  it('refuses an address saved as another host, before anything is sent, and never merges the two', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'https://a.example', method: 'password', username: 'eric', password: 'pw-a' })
    await h.connection.signIn({ url: 'https://b.example', method: 'password', username: 'eric', password: 'pw-b' })
    const logins = h.logins.length
    const result = await h.connection.editHost('https://b.example', { url: 'a.example', method: 'password', username: 'eric', password: 'pw-b' })
    // Repair offers to switch to the dashboard the address belongs to.
    expect(result).toMatchObject({ ok: false, savedAs: 'https://a.example' })
    expect(h.logins).toHaveLength(logins)
    expect(h.hostList.get!('https://a.example')).toMatchObject({ password: 'pw-a' })
    expect(h.hostList.list!().map(host => host.url)).toEqual(['https://a.example', 'https://b.example'])
    expect(h.connection.current()).toMatchObject({ url: 'https://b.example' })
  })

  it('leaves the host as it was when the new sign-in fails, and opens it again', async () => {
    const h = harness()
    await h.connection.signIn({ url: 'https://a.example', method: 'password', username: 'eric', password: 'pw' })
    await opened(h.connection, 'https://a.example')
    const result = await h.connection.editHost('https://a.example', { url: 'https://a.example', method: 'password', username: 'eric', password: 'wrong' })
    expect(result).toMatchObject({ ok: false })
    expect(h.hostList.load()).toMatchObject({ url: 'https://a.example', password: 'pw' })
    await opened(h.connection, 'https://a.example')
    expect(h.connection.current()).toMatchObject({ phase: 'open', url: 'https://a.example' })
  })

  it('keeps the proxy’s headers when none are given at the same origin', async () => {
    const h = harness()
    const headers = { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'shh' }
    await h.connection.signIn({ url: 'https://a.example', method: 'password', username: 'eric', password: 'pw', headers })
    expect(await h.connection.editHost('https://a.example', { url: 'https://a.example', method: 'password', username: 'other', password: 'pw' })).toMatchObject({ ok: true })
    expect(h.hostList.load()).toMatchObject({ username: 'other', headers })
  })
})

class MemoryStorage {
  map = new Map<string, string>()
  get length() {
    return this.map.size
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.map.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.map.set(k, v)
  }
  removeItem(k: string) {
    this.map.delete(k)
  }
}

describe('what this computer keeps for a moved host', () => {
  const from = 'https://a.example'
  const to = 'https://c.example'

  it('copies its own keys before the sign-in, and takes them back if it fails', () => {
    const s = new MemoryStorage()
    s.setItem(`conduit.pinnedReplies.${from}`, '[1]')
    s.setItem(`conduit.pinnedReplies.${from}:8443`, '[2]')
    s.setItem('conduit.lastHost', from)
    const written = copyHostData(from, to, s)
    expect(written).toEqual([`conduit.pinnedReplies.${to}`])
    expect(s.getItem(`conduit.pinnedReplies.${to}`)).toBe('[1]')
    undoHostCopy(written, s)
    expect(s.getItem(`conduit.pinnedReplies.${to}`)).toBeNull()
    expect(s.getItem(`conduit.pinnedReplies.${from}`)).toBe('[1]')
  })

  it('drops the old keys after, and renames whole addresses in values that hold several hosts', () => {
    const s = new MemoryStorage()
    s.setItem(`conduit.chatMarks.${from}`, '{}')
    s.setItem('conduit.lastHost', from)
    s.setItem('conduit.ledger', JSON.stringify([{ host: from }, { host: `${from}:8443` }, { key: `${from}\u0000chat` }]))
    copyHostData(from, to, s)
    finishHostMove(from, to, s)
    expect(s.getItem(`conduit.chatMarks.${from}`)).toBeNull()
    expect(s.getItem(`conduit.chatMarks.${to}`)).toBe('{}')
    expect(s.getItem('conduit.lastHost')).toBe(to)
    expect(JSON.parse(s.getItem('conduit.ledger')!)).toEqual([{ host: to }, { host: `${from}:8443` }, { key: `${to}\u0000chat` }])
  })

  it('moves the host’s unsent drafts', () => {
    const drafts = new DraftStore()
    drafts.save(draftStoreKey(from, 'chat1'), { text: 'hi', attachments: [], replyTo: null })
    drafts.moveHost(from, to)
    expect(drafts.peek(draftStoreKey(to, 'chat1'))).toMatchObject({ text: 'hi' })
    expect(drafts.peek(draftStoreKey(from, 'chat1'))).toBeNull()
  })

  it('follows the address the main process moved, where this window’s own list said another', () => {
    const s = new MemoryStorage()
    const guessed = 'https://b.example'
    s.setItem(`conduit.chatMarks.${from}`, '{}')
    s.setItem(`conduit.chatMarks.${guessed}`, '[]')
    // The window worked the move out from its own (older) list and copied that host's keys.
    const copied = copyHostData(guessed, to, s)
    expect(s.getItem(`conduit.chatMarks.${to}`)).toBe('[]')

    expect(followHostMove(from, to, guessed, copied, s)).toBe(from)

    // The guess's copy is gone and the host that moved has its keys at the new address.
    expect(s.getItem(`conduit.chatMarks.${to}`)).toBe('{}')
    expect(s.getItem(`conduit.chatMarks.${from}`)).toBeNull()
    expect(s.getItem(`conduit.chatMarks.${guessed}`)).toBe('[]')
  })

  it('takes the copies back when the main process moved no host, and when it moved the one it worked out', () => {
    const none = new MemoryStorage()
    none.setItem(`conduit.chatMarks.${from}`, '{}')
    const nothingCopied = copyHostData(from, to, none)
    expect(followHostMove(undefined, to, from, nothingCopied, none)).toBeNull()
    expect(none.getItem(`conduit.chatMarks.${to}`)).toBeNull()
    expect(none.getItem(`conduit.chatMarks.${from}`)).toBe('{}')

    const same = new MemoryStorage()
    same.setItem(`conduit.chatMarks.${from}`, '{}')
    same.setItem('conduit.lastHost', from)
    const written = copyHostData(from, to, same)
    expect(followHostMove(from, to, from, written, same)).toBe(from)
    expect(same.getItem(`conduit.chatMarks.${to}`)).toBe('{}')
    expect(same.getItem(`conduit.chatMarks.${from}`)).toBeNull()
    expect(same.getItem('conduit.lastHost')).toBe(to)
  })
})
