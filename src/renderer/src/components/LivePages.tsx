/**
 * Live Pages (hermes-conduit: Pages), after the phone's V2PagesViews and
 * PageCardBlock: the pages Hermes publishes with `conduit_page_publish` and
 * keeps updating, like Claude's artifacts. The section lists every store's
 * pages (this dashboard's profiles and bots, then every other combined
 * dashboard's), searched by title and description. A page opens over the
 * window, interactive, with its versions (an older one read-only) and Reload,
 * and keeps what the user enters on the host through `window.hermes.storage`.
 * A reply shows one where it writes `::page{id="…"}`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { KeptHost } from '@shared/ipc'
import { t } from '@shared/i18n'
import { dashboardHttp, gateway } from '../gateway'
import { ask, tell } from '../state/dialogs'
import { hostName } from '../state/hostNames'
import { KEPT_PROFILES_MAX_AGE_MS, profileNames } from '../state/keptHosts'
import {
  PAGES_CAPABILITY,
  PageData,
  PageStorage,
  matchingRows,
  pageRows,
  pagesPath,
  parseHtml,
  parseMeta,
  parsePages,
  rowKey,
  storeKey,
  titledRows,
  type PageDirective,
  type PageHttp,
  type PageMeta,
  type PageRow,
  type PageStore,
  type PageSummary
} from '../state/livePages'
import { STATUS_PATH, askAgainMs, askPluginStatus, pluginStatus, serves } from '../state/plugin'
import { relativeTime } from '../state/pulseLook'
import { Icon } from './icons'
import { PageCard, PageFull } from './PagePreview'
import { PageLoading } from './PageLoading'
import { PictureProfile } from './Picture'
import { Select } from './Select'

const code = (error: unknown): number | undefined => {
  const value = (error as { code?: unknown } | null)?.code
  return typeof value === 'number' ? value : undefined
}

/** A store's calls: this dashboard's, or another combined dashboard's through its kept connection. */
const httpFor = (store: Pick<PageStore, 'host'>): PageHttp => dashboardHttp(store.host)

// --- Whether any dashboard in reach keeps pages -------------------------------------

/**
 * Whether Live Pages has anything to show: this dashboard's plugin reports
 * `pages`, or another combined dashboard's does. The rail's section and a
 * reply's card wait on it; an ask that couldn't tell is asked again.
 */
export function useLivePagesServed(connected: boolean, host: string | undefined, kept: readonly KeptHost[]): { own: boolean | null; far: readonly string[] } {
  const [own, setOwn] = useState<{ host: string | undefined; served: boolean } | null>(null)
  const [far, setFar] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (!connected) return
    let live = true
    let timer: number | undefined
    const read = (attempt: number) => {
      void askPluginStatus(() => gateway.http('GET', STATUS_PATH)).then(status => {
        if (!live) return
        if (status) return setOwn({ host, served: status.state === 'reported' && serves(status, [PAGES_CAPABILITY]) })
        timer = window.setTimeout(() => read(attempt + 1), askAgainMs(attempt))
      })
    }
    read(0)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [connected, host])
  const liveUrls = kept
    .filter(h => h.state === 'live')
    .map(h => h.url)
    .join('\n')
  useEffect(() => {
    let live = true
    const urls = liveUrls ? liveUrls.split('\n') : []
    setFar(current => Object.fromEntries(Object.entries(current).filter(([url]) => urls.includes(url))))
    for (const url of urls) {
      void window.conduit
        .keptHttp(url, STATUS_PATH)
        .then(outcome => {
          if (!live || !outcome.ok) return
          const status = pluginStatus(outcome.result)
          if (status.state === 'reported') setFar(current => ({ ...current, [url]: serves(status, [PAGES_CAPABILITY]) }))
        })
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
  }, [liveUrls])
  const farServed = useMemo(() => Object.keys(far).filter(url => far[url]), [far])
  return { own: own && own.host === host ? own.served : null, far: farServed }
}

/** Another dashboard's profiles, read again after KEPT_PROFILES_MAX_AGE_MS as its artifacts' are. */
const farProfileNames = new Map<string, { names: string[]; at: number }>()
async function farProfiles(url: string): Promise<string[]> {
  const last = farProfileNames.get(url)
  if (last && Date.now() - last.at <= KEPT_PROFILES_MAX_AGE_MS) return last.names
  const listed = await window.conduit.keptHttp(url, '/api/profiles').catch(() => null)
  const read = listed?.ok ? profileNames(listed.result) : null
  if (read) farProfileNames.set(url, { names: read, at: Date.now() })
  return read ?? last?.names ?? ['default']
}

/** Where the Chats search looks for Live Pages: this dashboard's stores and the combined ones that keep pages. */
export interface PageSearch {
  connected: boolean
  /** This dashboard's stores (`ownStores`). */
  stores: readonly PageStore[]
  /** Whether this dashboard's plugin keeps pages; null until it has answered. */
  served: boolean | null
  /** The other combined dashboards whose plugins keep pages. */
  farHosts: readonly string[]
}

/**
 * The Live Pages whose title matches the Chats search, read once a search
 * starts (and again when the stores change), not at each key. A store that
 * can't be read lists none.
 */
export function useFoundPages(search: PageSearch | undefined, query: string): PageRow[] {
  const searching = !!search?.connected && query.trim().length > 0
  const [rows, setRows] = useState<PageRow[]>([])
  const own = search?.served ? search.stores : NO_STORES
  const ownKey = own.map(store => `${storeKey(store)}\u0000${store.label ?? ''}`).join('\n')
  const farKey = (search?.farHosts ?? []).join('\n')
  useEffect(() => {
    if (!searching) return
    let live = true
    void (async () => {
      const far: PageStore[] = []
      for (const url of farKey ? farKey.split('\n') : []) {
        const name = hostName(url)
        for (const profile of await farProfiles(url)) far.push({ host: url, profile, label: profile === 'default' ? name : `${name} · ${profile}` })
      }
      const read = await Promise.all(
        [...own, ...far].map(async store => {
          try {
            return { store, pages: parsePages(await httpFor(store)('GET', pagesPath(store.profile))) ?? [] }
          } catch {
            return { store, pages: [] }
          }
        })
      )
      if (live) setRows(pageRows(read))
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, ownKey, farKey])
  return useMemo(() => (searching ? titledRows(rows, query) : NO_ROWS), [searching, rows, query])
}

const NO_STORES: readonly PageStore[] = []
const NO_ROWS: PageRow[] = []

/** What a found page's row says under its title: whose it is, when it isn't the profile in use's. */
export const foundPageDetail = (row: PageRow): string => (row.store.label ? `${t('Live Page')} · ${row.store.label}` : t('Live Page'))

// --- A page's address ---------------------------------------------------------------

type PageFound = { url: string } | { gone: true } | { failed: string }
/** What a page's read found, and the page (`page`) it found it for: a card handed another page never reads this as its own. */
type Loaded = PageFound & { page: string }

/**
 * A version's HTML read from its store and handed to the page scheme with
 * its storage; `reads` counts Reload. Undefined while it's read.
 */
function usePageAddress(store: PageStore, id: string, version: number | null, reads: number): Loaded | undefined {
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined)
  const page = `${storeKey(store)}\u0000${id}\u0000${version ?? ''}`
  const key = `${page}\u0000${reads}`
  useEffect(() => {
    let live = true
    setLoaded(undefined)
    void (async () => {
      try {
        const html = parseHtml(await httpFor(store)('GET', pagesPath(store.profile, id, 'html', undefined, version)))
        if (!html) throw new Error(t('Update the Conduit plugin'))
        // A read that Reload or another version overtook takes none of the 40 addresses the main process keeps.
        if (!live) return
        const url = await window.conduit.pageUrl(html, true)
        if (!live) return
        setLoaded(url ? { page, url } : { page, failed: t('This page is too large to show here.') })
      } catch (error) {
        if (!live) return
        const status = code(error)
        setLoaded({ page, ...(status === 404 || status === 410 ? { gone: true as const } : { failed: error instanceof Error ? error.message : String(error) }) })
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return loaded
}

/** One storage per page shown, kept while its view lives, so a redraw doesn't hand the frame a new one. */
function usePageStorage(data: PageData, readOnly: boolean): PageStorage {
  return useMemo(() => new PageStorage(data, readOnly), [data, readOnly])
}

/** A page's data for the views of one card or one opened row: they share it, so each shows what the other saved. */
function usePageData(store: PageStore, id: string): PageData {
  const key = `${storeKey(store)}\u0000${id}`
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new PageData(id, store.profile, httpFor(store)), [key])
}

// --- A page over the window ---------------------------------------------------------

const versionTitle = (version: PageMeta['versions'][number], current: number): string => {
  const parts = [t('Version {number}', { number: version.number })]
  if (version.number === current) parts.push(t('Current'))
  if (version.createdAt) parts.push(new Date(version.createdAt * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
  return parts.join(' · ')
}

/**
 * A Live Page over the whole window: interactive, with its storage, its
 * versions (an older one opens read-only) and Reload. `first`: the version a
 * reply named. `onAll`: All Live Pages, from a reply's card.
 */
export function LivePageFull({
  store,
  id,
  title,
  first = null,
  data: given,
  onClose,
  onAll
}: {
  store: PageStore
  id: string
  title: string
  first?: number | null
  /** A reply's card's data, so the card shows what the page saves here. */
  data?: PageData
  onClose: () => void
  onAll?: () => void
}) {
  const own = usePageData(store, id)
  const data = given ?? own
  const [version, setVersion] = useState<number | null>(first)
  // The version a reply named is shown as it was, read-only even when it's the current one, as the reply's
  // card shows it (the phone's rule); picking a version in the menu ends that.
  const [named, setNamed] = useState(first !== null)
  const [reads, setReads] = useState(0)
  const [meta, setMeta] = useState<PageMeta | null>(null)
  const [metaFailed, setMetaFailed] = useState(false)
  const loaded = usePageAddress(store, id, version, reads)
  useEffect(() => {
    let live = true
    setMetaFailed(false)
    void httpFor(store)('GET', pagesPath(store.profile, id))
      .then(response => {
        if (!live) return
        const read = parseMeta(response)
        setMeta(read)
        setMetaFailed(!read)
      })
      .catch(() => live && setMetaFailed(true))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeKey(store), id, reads])
  // The version a reply named only reads its data, whatever the versions read says, until one is picked in the
  // menu. A version picked there is read-only when it's older than the current one.
  const older = named || (version !== null && (meta ? version < meta.current : !metaFailed))
  const storage = usePageStorage(data, older)
  const versions = meta?.versions ?? []
  const shown = version ?? meta?.current ?? null
  const url = loaded && 'url' in loaded ? loaded.url : undefined
  return (
    <PageFull
      url={url}
      name={meta?.title ?? title}
      onClose={onClose}
      storage={storage}
      note={
        loaded && 'gone' in loaded ? (
          <div className="empty">{t('Page no longer on the host')}</div>
        ) : loaded && 'failed' in loaded ? (
          <div className="empty">
            <p>{loaded.failed}</p>
            <button className="btn" onClick={() => setReads(count => count + 1)}>
              {t('Try Again')}
            </button>
          </div>
        ) : older && shown !== null ? (
          <div className="meta live-page-older">{t('Version {number}, read-only', { number: shown })}</div>
        ) : null
      }
    >
      {onAll ? (
        <button className="secondary" onClick={onAll}>
          {t('All Live Pages')}
        </button>
      ) : null}
      {versions.length > 1 && shown !== null ? (
        <Select
          aria-label={t('Version')}
          value={String(shown)}
          onChange={picked => {
            setNamed(false)
            setVersion(Number(picked) === meta!.current ? null : Number(picked))
          }}
        >
          {versions.map(entry => (
            <option key={entry.number} value={String(entry.number)}>
              {versionTitle(entry, meta!.current)}
            </option>
          ))}
        </Select>
      ) : null}
      <button className="secondary" onClick={() => setReads(count => count + 1)}>
        {t('Reload')}
      </button>
    </PageFull>
  )
}

// --- A reply's card -----------------------------------------------------------------

/** What the window gives a reply's cards: whether this dashboard keeps pages, and the way to the Live Pages section. */
export interface LivePagesHere {
  /** Null until the plugin has answered. */
  served: boolean | null
  onAll?: () => void
}

/** Where no window says (a chat's own window): the card asks the host itself, and has no list to go to. */
export const LivePagesContext = createContext<LivePagesHere>({ served: null })

/** Where a Live Page can't be drawn: the host no longer has it, or keeps none. */
function LivePageUnavailable({ reason }: { reason: 'gone' | 'unserved' }) {
  return (
    <div className="page-preview live-page-unavailable">
      <div className="page-preview-head">
        <span className="page-preview-name">{t('Live Page')}</span>
      </div>
      <div className="meta">{reason === 'gone' ? t('Page no longer on the host') : t('Live Pages need a newer Conduit plugin on your Hermes host.')}</div>
    </div>
  )
}

/** A page the card couldn't read and has no frame left to keep: what failed, and Try Again. */
function LivePageFailed({ name, message, onRetry }: { name: string; message: string; onRetry: () => void }) {
  return (
    <div className="page-preview live-page-unavailable">
      <div className="page-preview-head">
        <span className="page-preview-name">{name}</span>
      </div>
      <div className="meta">
        <p>{message}</p>
        <button className="btn" onClick={onRetry}>
          {t('Try Again')}
        </button>
      </div>
    </div>
  )
}

/**
 * A Live Page in a reply (`::page{id="…"}`), drawn as a `::preview` page is:
 * read from the chat's own profile and given its storage. A reply that names a
 * version shows that one as it was: its page reads its data but can't change it.
 */
export function LivePageCard({ page }: { page: PageDirective }) {
  const here = useContext(LivePagesContext)
  const profile = useContext(PictureProfile)
  const store = useMemo<PageStore>(() => ({ host: null, profile: profile ?? 'default' }), [profile])
  // Read again each time its full screen view closes: the main process keeps only the newest 40 addresses, so
  // the one this card had may be gone by then, and the page may have been published again meanwhile.
  const [reads, setReads] = useState(0)
  const loaded = usePageAddress(store, page.id, page.version, reads)
  const pageKey = `${storeKey(store)}\u0000${page.id}\u0000${page.version ?? ''}`
  const mine = loaded && loaded.page === pageKey ? loaded : undefined
  // The frame the card drew last for this page, kept for a read again that failed (the host didn't answer for a
  // moment) and cleared when another page or store arrives.
  const lastUrl = useRef<{ page: string; url: string } | null>(null)
  // An address the main process no longer serves: it keeps the newest 40, so a long session can drop this one, and
  // the card says what failed rather than draw its Not found frame with no reason and no Try Again.
  const [unserved, setUnserved] = useState<string | null>(null)
  const kept = lastUrl.current?.page === pageKey && lastUrl.current.url !== unserved ? lastUrl.current.url : undefined
  // Its full screen view shares the data: back from there, the card's frame loads again and shows what was saved.
  const data = usePageData(store, page.id)
  const storage = usePageStorage(data, page.version !== null)
  const [title, setTitle] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void httpFor(store)('GET', pagesPath(store.profile, page.id))
      .then(response => live && setTitle(parseMeta(response)?.title ?? null))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [store, page.id])
  useEffect(() => {
    if (!mine) return
    if ('url' in mine) {
      lastUrl.current = { page: pageKey, url: mine.url }
      if (unserved) setUnserved(null)
      return
    }
    if (!('failed' in mine) || !kept) return
    let live = true
    void window.conduit
      .pageServed(kept)
      .catch(() => true)
      .then(served => live && !served && setUnserved(kept))
    return () => {
      live = false
    }
  }, [mine, kept, pageKey, unserved])
  if (here.served === false) return <LivePageUnavailable reason="unserved" />
  if (mine && 'gone' in mine) return <LivePageUnavailable reason="gone" />
  const name = title ?? t('Live Page')
  const failed = mine && 'failed' in mine ? mine.failed : null
  if (failed && !kept) return <LivePageFailed name={name} message={failed} onRetry={() => setReads(count => count + 1)} />
  const url = mine && 'url' in mine ? mine.url : failed ? kept : undefined
  return (
    <PageCard
      url={url}
      name={name}
      title={name}
      storage={storage}
      full={close => (
        <LivePageFull
          store={store}
          id={page.id}
          title={name}
          first={page.version}
          data={data}
          onClose={() => {
            setReads(count => count + 1)
            close()
          }}
          onAll={
            here.onAll
              ? () => {
                  close()
                  here.onAll!()
                }
              : undefined
          }
        />
      )}
    />
  )
}

// --- The section --------------------------------------------------------------------

type Read = { pages: PageSummary[] } | { error: string } | { unserved: true }

const detail = (row: PageRow, now: Date): string => {
  const parts: string[] = []
  if (row.store.label) parts.push(row.store.label)
  if (row.page.updatedAt) parts.push(relativeTime(new Date(row.page.updatedAt * 1000), now))
  parts.push(row.page.versionCount === 1 ? t('1 version') : t('{count} versions', { count: row.page.versionCount }))
  return parts.join(' · ')
}

/**
 * The Live Pages section: every store's pages, the one changed last first,
 * each row naming whose it is when it isn't the profile in use's. A store that
 * can't be read keeps the rows it showed; the list fails only when none answered.
 */
export function LivePages({
  connected,
  stores,
  served,
  farHosts,
  children
}: {
  connected: boolean
  /** This dashboard's stores (`ownStores`). */
  stores: readonly PageStore[]
  /** Whether this dashboard's plugin keeps pages; null until it has answered. */
  served: boolean | null
  /** The other combined dashboards whose plugins keep pages. */
  farHosts: readonly string[]
  children?: ReactNode
}) {
  const [reads, setReads] = useState<Record<string, Read>>({})
  const [farStores, setFarStores] = useState<PageStore[]>([])
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<PageRow | null>(null)
  const [now, setNow] = useState(() => new Date())
  const run = useRef(0)
  const ownKey = served ? stores.map(store => `${storeKey(store)}\u0000${store.label ?? ''}`).join('\n') : ''
  const farKey = farHosts.join('\n')

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!connected) return
    const mine = ++run.current
    const own = served ? [...stores] : []
    setLoading(true)
    void (async () => {
      const far: PageStore[] = []
      for (const url of farHosts) {
        const name = hostName(url)
        for (const profile of await farProfiles(url)) far.push({ host: url, profile, label: profile === 'default' ? name : `${name} · ${profile}` })
      }
      if (mine !== run.current) return
      setFarStores(far)
      const all = [...own, ...far]
      const answers = await Promise.all(
        all.map(async (store): Promise<[string, Read]> => {
          try {
            const pages = parsePages(await httpFor(store)('GET', pagesPath(store.profile)))
            return [storeKey(store), pages ? { pages } : { error: t('Update the Conduit plugin') }]
          } catch (error) {
            return [storeKey(store), code(error) === 404 ? { unserved: true } : { error: error instanceof Error ? error.message : String(error) }]
          }
        })
      )
      if (mine !== run.current) return
      setReads(current => {
        const next: Record<string, Read> = {}
        for (const [key, read] of answers) {
          const last = current[key]
          // A store that couldn't be read keeps the rows it showed.
          next[key] = 'error' in read && last && 'pages' in last ? last : read
        }
        return next
      })
      setLoading(false)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, ownKey, farKey, reload])

  const allStores = useMemo(() => [...(served ? stores : []), ...farStores], [served, stores, farStores])
  const rows = useMemo(
    () =>
      pageRows(
        allStores.flatMap(store => {
          const read = reads[storeKey(store)]
          return read && 'pages' in read ? [{ store, pages: read.pages }] : []
        })
      ),
    [allStores, reads]
  )
  const shown = useMemo(() => matchingRows(rows, query), [rows, query])
  const answered = allStores.filter(store => reads[storeKey(store)]).length
  const failure = allStores.map(store => reads[storeKey(store)]).find((read): read is { error: string } => !!read && 'error' in read)
  const anyRead = allStores.some(store => {
    const read = reads[storeKey(store)]
    return read && 'pages' in read
  })

  const remove = useCallback(async (row: PageRow) => {
    if (!(await ask(`${t('Delete this page?')}\n\n${t('Hermes removes the page, every version of it and what it saved.')}`, { confirm: t('Delete'), destructive: true }))) return
    const key = storeKey(row.store)
    const without = (current: Record<string, Read>): Record<string, Read> => {
      const read = current[key]
      return read && 'pages' in read ? { ...current, [key]: { pages: read.pages.filter(page => page.id !== row.page.id) } } : current
    }
    // Off the list at once; back if the host keeps it.
    setReads(without)
    try {
      await httpFor(row.store)('DELETE', pagesPath(row.store.profile, row.page.id))
    } catch (error) {
      if (code(error) === 404) return
      setReads(current => {
        const read = current[key]
        if (!read || !('pages' in read) || read.pages.some(page => page.id === row.page.id)) return current
        return { ...current, [key]: { pages: [...read.pages, row.page].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)) } }
      })
      void tell(t('Couldn’t delete the page. Try again.'))
    }
  }, [])

  const nothingServes = served === false && farHosts.length === 0
  return (
    <main className="needs live-pages-section">
      <div className="needs-inner">
        <div className="pulse-head">
          <h1>{t('Live Pages')}</h1>
          <span className="spacer" />
          <button className="iconbtn" aria-label={t('Refresh')} title={t('Refresh')} disabled={!connected || loading} onClick={() => setReload(count => count + 1)}>
            <Icon name="refresh" />
          </button>
        </div>
        {children}
        {rows.length > 0 || query ? (
          <label className="chatlist-search ws-search live-pages-search">
            <Icon name="search" />
            <input type="search" value={query} placeholder={t('Search Live Pages')} aria-label={t('Search Live Pages')} onChange={event => setQuery(event.target.value)} />
          </label>
        ) : null}
        {!connected && rows.length === 0 ? (
          <div className="empty">{t('Connect to Hermes to see your Live Pages.')}</div>
        ) : nothingServes ? (
          <div className="empty">
            <p>{t('Update the Conduit plugin')}</p>
            <p className="meta">{t('Live Pages need a newer Conduit plugin on your Hermes host.')}</p>
          </div>
        ) : rows.length === 0 && failure && !anyRead ? (
          <div className="empty">
            <p>{t('Live Pages couldn’t load')}</p>
            <p className="meta">{failure.error}</p>
            <button className="btn" disabled={loading} onClick={() => setReload(count => count + 1)}>
              {t('Try Again')}
            </button>
          </div>
        ) : rows.length === 0 && (served === null || loading || answered < allStores.length) ? (
          <PageLoading />
        ) : shown.length === 0 && query.trim() ? (
          <div className="empty">
            <p>{t('No Results')}</p>
            <p className="meta">{t('Nothing here matches.')}</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="empty">
            <p>{t('No Live Pages Yet')}</p>
            <p className="meta">{t('Ask Hermes for a tracker, a checklist or a calculator and it can publish one here. A page keeps what you enter in it.')}</p>
          </div>
        ) : (
          <ul className="inbox-list live-pages-list" role="list">
            {shown.map(row => (
              <li key={row.key} className="inbox-row live-page-row">
                <button className="inbox-row-main" onClick={() => setOpen(row)}>
                  <span className="live-page-glyph" aria-hidden="true">
                    <Icon name="window" />
                  </span>
                  <span className="inbox-row-body">
                    <span className="inbox-row-top">
                      <span className="inbox-row-title live-page-title">{row.page.title}</span>
                    </span>
                    {row.page.description ? <span className="inbox-row-preview">{row.page.description}</span> : null}
                    <span className="inbox-row-preview live-page-detail">{detail(row, now)}</span>
                  </span>
                </button>
                <button className="iconbtn inbox-read-toggle" aria-label={t('Delete {title}', { title: row.page.title })} title={t('Delete')} onClick={() => void remove(row)}>
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open ? <LivePageFull key={rowKey(open.store, open.page.id)} store={open.store} id={open.page.id} title={open.page.title} onClose={() => setOpen(null)} /> : null}
    </main>
  )
}
