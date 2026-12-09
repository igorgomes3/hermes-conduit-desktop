/**
 * Live Pages, after the phone's Pages.swift and PageStorageBridge.swift
 * (hermes-conduit: Pages): the named HTML pages Hermes publishes with the
 * plugin's `conduit_page_publish` tool and keeps updating, each publish a
 * version, each page with a small store of its own on the host that the page
 * reaches as `window.hermes.storage`. The plugin keeps them per profile
 * (capability `pages`); a reply shows one with `::page{id="…"}`.
 */

import { searchFold } from './searchFold'

export const PAGES_PATH = '/api/plugins/conduit_push/pages'
export const PAGES_CAPABILITY = 'pages'
/** The host's limit on a page's data, which a single value can't pass. */
export const MAX_VALUE_BYTES = 256 * 1024

const PAGE_ID = /^[a-z0-9-]{3,64}$/
const DATA_KEY = /^[A-Za-z0-9._-]{1,128}$/

export const isPageId = (id: unknown): id is string => typeof id === 'string' && PAGE_ID.test(id)
// Not '.' or '..': the URL reads those as path steps, so `data/..` would be the page's own route (a remove would delete the page).
export const isDataKey = (key: unknown): key is string => typeof key === 'string' && key !== '.' && key !== '..' && DATA_KEY.test(key)

export interface PageSummary {
  id: string
  title: string
  description: string
  /** Seconds since 1970; 0 when the host didn't say. */
  updatedAt: number
  /** The version a page opens on. */
  current: number
  versionCount: number
}

export interface PageVersion {
  number: number
  createdAt: number
  note: string | null
}

export interface PageMeta extends PageSummary {
  /** Newest first. */
  versions: PageVersion[]
}

type Row = Record<string, unknown>
const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const seconds = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
const whole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null)

export function parseSummary(raw: unknown): PageSummary | null {
  if (!isRow(raw) || !isPageId(raw.id)) return null
  const versions = Array.isArray(raw.versions) ? raw.versions.filter(isRow) : null
  const numbers = versions?.map(v => whole(v.n)).filter((n): n is number => n !== null) ?? []
  return {
    id: raw.id,
    title: text(raw.title) || raw.id,
    description: text(raw.description),
    updatedAt: seconds(raw.updated_at) || seconds(raw.created_at),
    current: whole(raw.current) ?? (numbers.length ? Math.max(...numbers) : 1),
    versionCount: whole(raw.version_count) ?? (numbers.length || 1)
  }
}

/** `GET /pages`: the pages, the one changed last first. Null for an answer that isn't the plugin's. */
export function parsePages(response: unknown): PageSummary[] | null {
  if (!isRow(response) || response.ok === false || !Array.isArray(response.pages)) return null
  return response.pages
    .map(parseSummary)
    .filter((page): page is PageSummary => page !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
}

/** `GET /pages/{id}`: the page with its versions, newest first. */
export function parseMeta(response: unknown): PageMeta | null {
  if (!isRow(response) || response.ok === false) return null
  const raw = isRow(response.page) ? response.page : response
  const summary = parseSummary(raw)
  if (!summary) return null
  const versions = (Array.isArray(raw.versions) ? raw.versions : [])
    .filter(isRow)
    .map(v => ({ number: whole(v.n), createdAt: seconds(v.created_at), note: text(v.note) || null }))
    .filter((v): v is PageVersion => v.number !== null)
    .sort((a, b) => b.number - a.number)
  return { ...summary, versions }
}

/** `/pages`, or a page's route under it, as `profile`; `version` for the HTML route's `v`. */
export function pagesPath(profile?: string | null, id?: string, part?: 'html' | 'data', key?: string, version?: number | null): string {
  let path = PAGES_PATH
  for (const piece of [id, part, key]) if (piece !== undefined) path += `/${encodeURIComponent(piece)}`
  const query = new URLSearchParams()
  if (version != null) query.set('v', String(version))
  if (profile && profile !== 'default') query.set('profile', profile)
  const asked = query.toString()
  return asked ? `${path}?${asked}` : path
}

/** A version's HTML as the dashboard hands text back: the text itself, or wrapped by a plugin that answers JSON. */
export function parseHtml(response: unknown): string | null {
  const html = typeof response === 'string' ? response : isRow(response) ? (typeof response.html === 'string' ? response.html : typeof response.value === 'string' ? response.value : null) : null
  return html && html.trim() ? html : null
}

// --- A reply's `::page{id="…"}` ---------------------------------------------------

export interface PageDirective {
  id: string
  /** The version the reply named; null follows the page's current one. */
  version: number | null
}

/** After the phone's TranscriptDirectives: the directive starts a word, its values quoted as the host writes them or bare. */
const PAGE_LINE = /(?:^|(?<=\s))::page\{([^{}\n]{0,256})\}/g

/** A bare value is any run without spaces or quotes, so one that is no id or whole number (`v=1.5`) fails the checks below as its quoted form does, and isn't read as left out. */
function attribute(body: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s"'=]+)(?=\\s|$))`).exec(body)
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : null
}

/** A directive's body as a page, or null when it names no well-formed id or a version that isn't a whole number. */
export function pageDirective(body: string): PageDirective | null {
  const id = attribute(body, 'id')
  if (!isPageId(id)) return null
  const v = attribute(body, 'v')
  if (v === null) return { id, version: null }
  if (!/^[0-9]{1,9}$/.test(v) || Number(v) < 1) return null
  return { id, version: Number(v) }
}

/** The page directives in a line, each with where it stands; none inside a code span. */
export function pageDirectives(line: string): { index: number; length: number; page: PageDirective }[] {
  const found: { index: number; length: number; page: PageDirective }[] = []
  for (const match of line.matchAll(PAGE_LINE)) {
    const index = match.index ?? 0
    const ticks = (line.slice(0, index).match(/`/g) ?? []).length
    if (ticks % 2 === 1 && line.indexOf('`', index) >= 0) continue
    const page = pageDirective(match[1] ?? '')
    if (page) found.push({ index, length: match[0].length, page })
  }
  return found
}

// --- The list ---------------------------------------------------------------------

/** One store the list reads: a profile's pages on this dashboard (`host` null) or on another combined one. */
export interface PageStore {
  host: string | null
  profile: string
  /** The profile's, the bot's or the dashboard's name; none for the profile in use. */
  label?: string
}

export interface PageRow {
  key: string
  store: PageStore
  page: PageSummary
}

export const storeKey = (store: PageStore) => `${store.host ?? ''}\u0000${store.profile.toLowerCase()}`
export const rowKey = (store: PageStore, id: string) => `${storeKey(store)}\u0000${id}`

/** Every store's pages as one list, the page changed last first, whichever store keeps it. */
export function pageRows(stores: readonly { store: PageStore; pages: readonly PageSummary[] }[]): PageRow[] {
  const rows: PageRow[] = []
  const seen = new Set<string>()
  for (const { store, pages } of stores) {
    for (const page of pages) {
      const key = rowKey(store, page.id)
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({ key, store, page })
    }
  }
  return rows.sort((a, b) => b.page.updatedAt - a.page.updatedAt || a.key.localeCompare(b.key))
}

/** The list's search: the title, the description and the store's name. */
export function matchingRows(rows: readonly PageRow[], query: string): PageRow[] {
  const words = query.trim().toLowerCase()
  if (!words) return [...rows]
  return rows.filter(row => [row.page.title, row.page.description, row.store.label ?? ''].some(value => value.toLowerCase().includes(words)))
}

/** The Chats search's Live Pages: by title alone, accents and case folded as its chats are (`searchFold`). */
export function titledRows(rows: readonly PageRow[], query: string): PageRow[] {
  const words = searchFold(query.trim())
  if (!words) return []
  return rows.filter(row => searchFold(row.page.title).includes(words))
}

/**
 * The stores this dashboard's list reads, as the phone's `pageSources`: the
 * profile in use (or, on All, the default one and every profile All shows),
 * then each other bot's profile, since a bot publishes into its own.
 */
export function ownStores(profile: string | null, all: readonly string[], bots: readonly { name: string; title?: string }[]): PageStore[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const first = profile ?? 'default'
  const listed = [first, ...(profile ? [] : all)].filter((name, index, names) => names.findIndex(other => same(other, name)) === index)
  const name = (profile: string) => bots.find(bot => same(bot.name, profile))?.title || profile
  const stores: PageStore[] = listed.map(listedProfile => (same(listedProfile, first) ? { host: null, profile: listedProfile } : { host: null, profile: listedProfile, label: name(listedProfile) }))
  for (const bot of bots) {
    if (!listed.some(listedProfile => same(listedProfile, bot.name))) stores.push({ host: null, profile: bot.name, label: bot.title || bot.name })
  }
  return stores
}

// --- A page's storage ---------------------------------------------------------------

/** A dashboard call for one page's store; throws with the status as `code`, as the gateway does. */
export type PageHttp = (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<unknown>

/** The codes a page's promise rejects with, as on the phone. */
export type StorageRefusal = 'bad_request' | 'bad_key' | 'too_large' | 'read_only' | 'gone' | 'unavailable'

export type StorageAnswer = { ok: true; value: string | null } | { ok: false; error: StorageRefusal }

class Refused extends Error {
  constructor(readonly refusal: StorageRefusal) {
    super(refusal)
  }
}

const refusalOf = (error: unknown): StorageRefusal => {
  if (error instanceof Refused) return error.refusal
  const code = (error as { code?: unknown } | null)?.code
  return code === 404 || code === 410 ? 'gone' : code === 413 ? 'too_large' : code === 400 ? 'bad_key' : 'unavailable'
}

/**
 * A page's data as its views share it: read from the host once, changed on the
 * host first, so what it holds is what the host took. A reply's card and its
 * full screen view hold the same one, so the card shows what was saved full
 * screen; a read waits for the changes still on their way.
 */
export class PageData {
  private data: Record<string, unknown> | null = null
  private reading: Promise<Record<string, unknown>> | null = null
  private changes: Promise<unknown> = Promise.resolve()

  constructor(
    readonly pageId: string,
    private readonly profile: string | undefined,
    private readonly http: PageHttp
  ) {}

  /** The data, once every change asked before this has landed or failed. */
  async read(): Promise<Record<string, unknown>> {
    await this.changes.catch(() => undefined)
    return this.loaded()
  }

  /** One change, after the ones before it: the host first, then the copy here. */
  change(key: string, value?: { value: unknown }): Promise<void> {
    const done = this.changes
      .catch(() => undefined)
      .then(async () => {
        const data = await this.loaded()
        if (value) {
          await this.http('PUT', pagesPath(this.profile, this.pageId, 'data', key), value)
          data[key] = value.value
        } else {
          await this.http('DELETE', pagesPath(this.profile, this.pageId, 'data', key))
          delete data[key]
        }
      })
    this.changes = done
    return done
  }

  /** Read from the host the first time it's asked for; calls that ask together share the read. */
  private loaded(): Promise<Record<string, unknown>> {
    if (this.data) return Promise.resolve(this.data)
    this.reading ??= this.http('GET', pagesPath(this.profile, this.pageId, 'data'))
      .then(response => {
        const data = isRow(response) && isRow(response.data) ? { ...response.data } : {}
        this.data = data
        return data
      })
      .finally(() => {
        this.reading = null
      })
    return this.reading
  }
}

/**
 * One view's storage over a page's data. An older version, or the version a
 * reply named, reads the data but can't change it.
 */
export class PageStorage {
  private readonly data: PageData

  constructor(pageId: string, profile: string | undefined, http: PageHttp, readOnly?: boolean)
  constructor(data: PageData, readOnly?: boolean)
  constructor(first: string | PageData, second?: string | boolean, http?: PageHttp, third = false) {
    if (first instanceof PageData) {
      this.data = first
      this.readOnly = second === true
    } else {
      this.data = new PageData(first, second as string | undefined, http!)
      this.readOnly = third
    }
  }

  readonly readOnly: boolean

  get pageId(): string {
    return this.data.pageId
  }

  /** One call from the page: the JSON text its promise resolves with (null for nothing), or the code it rejects with. */
  async answer(message: unknown): Promise<StorageAnswer> {
    try {
      return { ok: true, value: await this.reply(message) }
    } catch (error) {
      return { ok: false, error: refusalOf(error) }
    }
  }

  private async reply(message: unknown): Promise<string | null> {
    if (!isRow(message) || typeof message.op !== 'string') throw new Refused('bad_request')
    const key = message.key
    switch (message.op) {
      case 'keys':
        return JSON.stringify(Object.keys(await this.data.read()).sort())
      case 'get': {
        if (!isDataKey(key)) throw new Refused('bad_key')
        const data = await this.data.read()
        return Object.prototype.hasOwnProperty.call(data, key) ? JSON.stringify(data[key]) : null
      }
      case 'set': {
        if (!isDataKey(key)) throw new Refused('bad_key')
        if (this.readOnly) throw new Refused('read_only')
        if (typeof message.value !== 'string') throw new Refused('bad_request')
        if (new TextEncoder().encode(message.value).length > MAX_VALUE_BYTES) throw new Refused('too_large')
        let value: unknown
        try {
          value = JSON.parse(message.value)
        } catch {
          throw new Refused('bad_request')
        }
        await this.data.change(key, { value })
        return null
      }
      case 'remove': {
        if (!isDataKey(key)) throw new Refused('bad_key')
        if (this.readOnly) throw new Refused('read_only')
        await this.data.change(key)
        return null
      }
      default:
        throw new Refused('bad_request')
    }
  }
}
