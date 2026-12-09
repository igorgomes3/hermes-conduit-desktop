import { answerKeeper, keptAnswer } from '../state/keptAnswers'
import { keptLarge, largeKeeper } from '../state/keptLarge'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway, shownHostHttp } from '../gateway'
import { startRestart } from '../state/hostActions'
import {
  CATALOG_PATH,
  catalogToKeep,
  HUB_PATH,
  INSTALL_PATH,
  filterCatalog,
  filterInstalled,
  installBody,
  parseCatalog,
  parseInstall,
  parseInstalled,
  parseUpdate,
  readCatalog,
  pluginPath,
  sourceEntry,
  type CatalogPlugin,
  type InstalledPlugin
} from '../state/plugins'
import { scoped } from '../state/capabilities'
import { settingsRow } from '../state/pluginSettings'
import { PluginSettingsForm } from './PluginSettingsForm'
import { ask, tell } from '../state/dialogs'
import { PageLoading } from './PageLoading'
import { DesktopPluginsSection } from './DesktopPluginsSection'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span />
    </label>
  )
}

const tierTitle = (tier: CatalogPlugin['tier']) => (tier === 'official' ? t('Official') : tier === 'verified' ? t('Verified') : t('Community'))

/**
 * The Plugins tab, after the phone's: installed plugins with their switch,
 * Update and Remove, then the catalog's plugins not installed yet, each
 * with what it adds and Install. Only the default profile changes them.
 */
/** A kept answer read the way Hermes' is, or null when there's none or it no longer parses. */
function keptList<T>(path: string, parse: (raw: unknown) => T): T | null {
  const kept = keptAnswer(path)
  if (kept === undefined) return null
  try {
    return parse(kept)
  } catch {
    return null
  }
}

export function PluginsTab({ profile, query, host }: { profile: string; query: string; host?: string }) {
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null)
  const [catalog, setCatalog] = useState<CatalogPlugin[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [catalogFailed, setCatalogFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [restart, setRestart] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // Hermes' own plugin list, for each plugin's settings form; none on a Hermes without it.
  const [manage, setManage] = useState<unknown>(null)
  const canManage = profile === 'default'

  const generation = useRef(0)
  /**
   * This instance's calls, to the dashboard it was drawn for: once another is shown, main refuses a
   * call pinned to the old one instead of sending it to the new one (issue 1182's rule, the other
   * tabs' `pinned(host)`). Reads and writes alike, since `act` re-reads after a switch.
   */
  const http = useMemo(() => (host ? shownHostHttp(host) : gateway.http), [host])
  /**
   * The confirmation this instance has up, if any. Answering one after the shown dashboard changed
   * would remove, install or update on the dashboard now shown, so the dialog dies with the tab
   * that asked it, as `dialogs.ts` asks of every question (issue 1233).
   */
  const asking = useRef<AbortController | null>(null)
  useEffect(() => () => asking.current?.abort(), [])
  /** `ask`, with this instance's signal: the promise answers false if the tab went away first. */
  const confirm = async (text: string, options: { confirm?: string; destructive?: boolean } = {}) => {
    asking.current?.abort()
    const mine = new AbortController()
    asking.current = mine
    try {
      return await ask(text, { ...options, signal: mine.signal })
    } finally {
      if (asking.current === mine) asking.current = null
    }
  }
  const restartRequest = (method: 'GET' | 'POST', path: string) => http(method, path, method === 'POST' ? {} : undefined, 30_000)
  /** The load whose catalog answer was drawn, so a kept one read later never covers it. */
  const catalogAnswered = useRef(0)

  const load = useCallback(async () => {
    // Another profile's answer landing late is dropped, not drawn under this one.
    const mine = ++generation.current
    const current = () => generation.current === mine
    setError(null)
    const keepHub = answerKeeper(scoped(HUB_PATH, profile))
    // The catalog is the same for every profile: kept once per dashboard, trimmed to what the tab
    // draws and in IndexedDB, since it's far past what one localStorage entry holds.
    const keepCatalog = largeKeeper(CATALOG_PATH)
    // Each answer is drawn the moment it lands: the installed list comes from the hub and
    // must not wait on the catalog, which is the slower of the two on a large host
    // (desktop#444).
    const hubRead = http('GET', scoped(HUB_PATH, profile)).then(
      value => {
        if (!current()) return
        try {
          setInstalled(parseInstalled(value))
          keepHub(value)
        } catch {
          setError(t("Couldn't load agent plugins"))
        }
      },
      reason => {
        if (current()) setError(`${t("Couldn't load agent plugins")} ${message(reason)}`)
      }
    )
    const catalogRead = readCatalog((method, path, body, timeout) => http(method, path, body, timeout)).then(
      value => {
        // A read a newer load replaced says nothing: it would draw over the newer one's answer.
        if (!current()) return
        try {
          setCatalog(parseCatalog(value))
          setCatalogFailed(false)
          catalogAnswered.current = mine
          keepCatalog(catalogToKeep(value))
        } catch {
          if (current()) setCatalogFailed(true)
        }
      },
      // A read a newer load replaced says nothing about the one still out.
      () => {
        if (current()) setCatalogFailed(true)
      }
    )
    const manageRead = gateway.rpc('plugins.manage', { action: 'list', profile }).then(
      value => {
        if (current()) setManage(value)
      },
      () => {
        if (current()) setManage(null)
      }
    )
    await Promise.allSettled([hubRead, catalogRead, manageRead])
  }, [profile, http])

  // The load of the profile on screen now: a change that settles after a profile switch reloads that one.
  const latestLoad = useRef(load)
  latestLoad.current = load

  useEffect(() => {
    // What the tab listed last time on this dashboard and profile, until Hermes answers again.
    setInstalled(keptList(scoped(HUB_PATH, profile), parseInstalled))
    const asked = generation.current + 1
    void load()
    // The kept catalog comes from IndexedDB, so it may land after Hermes' answer: it's drawn only
    // while none has come for this load.
    void keptLarge(CATALOG_PATH).then(kept => {
      if (kept === undefined || generation.current !== asked || catalogAnswered.current === asked) return
      try {
        const list = parseCatalog(kept)
        setCatalog(current => current ?? list)
      } catch {
        // A kept answer that no longer parses is just not shown.
      }
    })
  }, [load])

  async function act(name: string, run: () => Promise<void>) {
    setBusy(name)
    setNote(null)
    try {
      await run()
    } catch (e) {
      void tell(message(e))
    } finally {
      setBusy(null)
      void latestLoad.current()
    }
  }

  const flip = (plugin: InstalledPlugin, on: boolean) =>
    act(plugin.name, async () => {
      setInstalled(list => list && list.map(p => (p.name === plugin.name ? { ...p, status: on ? 'enabled' : 'disabled' } : p)))
      await http('POST', `${pluginPath(plugin.name)}/${on ? 'enable' : 'disable'}`, {}, 60_000)
      // Turning one off waits for a restart; on loads it live when the gateway can.
      if (!on) setRestart(true)
    })

  const update = (plugin: InstalledPlugin, accept = false) =>
    act(plugin.name, async () => {
      const outcome = parseUpdate(await http('POST', `${pluginPath(plugin.folder)}/update`, accept ? { accept_capabilities: true } : {}, 180_000))
      if (outcome.kind === 'consent') {
        if (await confirm(`${t('Plugin requires approval for {name}', { name: plugin.name })}\n\n${outcome.lines.join('\n')}`)) {
          setBusy(null)
          await update(plugin, true)
        }
        return
      }
      if (outcome.kind === 'upToDate') setNote(t('{name} is up to date.', { name: plugin.name }))
      else if (outcome.restart) setRestart(true)
    })

  const remove = async (plugin: InstalledPlugin) => {
    if (!(await confirm(t('Remove {name}?', { name: plugin.name }), { confirm: t('Remove'), destructive: true }))) return
    void act(plugin.name, async () => {
      await http('DELETE', pluginPath(plugin.folder), undefined, 60_000)
      setRestart(true)
    })
  }

  const install = async (entry: CatalogPlugin) => {
    if (!(await confirm(t('Install {name}?', { name: entry.title })))) return
    void act(entry.name, async () => {
      const outcome = parseInstall(await http('POST', INSTALL_PATH, installBody(entry), 180_000), entry)
      if (outcome.restart) setRestart(true)
      setNote(
        outcome.missingEnv.length
          ? t('{name} is installed. It needs {keys} set before it works.', { name: outcome.name, keys: outcome.missingEnv.join(', ') })
          : t('{name} is installed.', { name: outcome.name })
      )
    })
  }

  // The desktop plugins come from another read, usually back long before
  // Hermes' own list: they show without waiting for it.
  if (!installed && !error)
    return (
      <>
        <PageLoading />
        <DesktopPluginsSection host={host} />
      </>
    )
  const shown = filterInstalled(installed ?? [], query)
  const available = filterCatalog(catalog ?? [], query)
  return (
    <>
      {!canManage ? <p className="meta">{t("Hermes installs plugins for the host's default profile. Switch to it to change them.")}</p> : null}
      {restart ? (
        <div className="cap-restart">
          <span>{t('Restart the gateway to apply plugin changes.')}</span>
          {host ? (
            <button
              className="secondary"
              onClick={() => {
                setRestart(false)
                void startRestart(host, restartRequest)
              }}
            >
              {t('Restart Hermes')}
            </button>
          ) : null}
        </div>
      ) : null}
      {note ? <p className="meta cap-note">{note}</p> : null}
      <section className="pset-section">
        <h2>{t('Plugins')}</h2>
        <p className="meta">{t('Plugins extend the agent with tools, hooks and providers.')}</p>
        {error ? <p className="error-text">{error}</p> : null}
        {installed && !installed.length ? <p className="meta">{t('No agent plugins installed for this profile.')}</p> : null}
        {installed?.length && !shown.length ? <p className="meta">{t('No matching plugins')}</p> : null}
        {shown.map(plugin => {
          const expanded = open === `i:${plugin.name}`
          const entry = catalog ? sourceEntry(plugin, catalog) : undefined
          return (
            <div key={plugin.name} className={`cap-row-block${plugin.status === 'enabled' ? '' : ' off'}`}>
              <div className="cap-row">
                <button className="cap-row-text" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : `i:${plugin.name}`)}>
                  <strong>{plugin.name}</strong>
                  <span className="cap-badge">
                    {[
                      plugin.version ? `v${plugin.version}` : '',
                      plugin.source,
                      plugin.status === 'inactive' ? t('Installed but not running') : '',
                      entry?.updateAvailable ? t('Update available') : ''
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {plugin.description && !expanded ? <span className="meta cap-clamp">{plugin.description}</span> : null}
                </button>
                <Switch
                  label={plugin.name}
                  checked={plugin.status === 'enabled'}
                  disabled={!canManage || busy === plugin.name}
                  onChange={on => void flip(plugin, on)}
                />
              </div>
              {expanded ? (
                <div className="cap-detail">
                  {plugin.description ? <p className="meta">{plugin.description}</p> : null}
                  {plugin.authCommand ? (
                    <div className="meta">
                      {t('Sign in on the host with')} <code>{plugin.authCommand}</code>
                    </div>
                  ) : null}
                  {entry ? <CatalogFacts entry={entry} /> : null}
                  {(() => {
                    const row = settingsRow(manage, plugin.name, plugin.folder)
                    return row ? (
                      <PluginSettingsForm
                        pluginKey={typeof row.key === 'string' && row.key ? row.key : plugin.name}
                        row={row}
                        profile={profile}
                        canManage={canManage}
                        onSaved={() => void load()}
                      />
                    ) : null
                  })()}
                  {canManage && (plugin.canUpdate || plugin.canRemove) ? (
                    <div className="pset-actions">
                      {plugin.canUpdate ? (
                        <button className="secondary" disabled={busy === plugin.name} onClick={() => void update(plugin)}>
                          {busy === plugin.name ? t('Working…') : t('Update')}
                        </button>
                      ) : null}
                      {plugin.canRemove ? (
                        <button className="secondary danger" disabled={busy === plugin.name} onClick={() => remove(plugin)}>
                          {t('Remove')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </section>
      <DesktopPluginsSection host={host} />
      <section className="pset-section">
        <h2>{t('Plugin catalog')}</h2>
        <p className="meta">{t("Reviewed plugins from Hermes' catalog.")}</p>
        {catalogFailed && !catalog ? <p className="meta">{t("Couldn't load the catalog.")}</p> : null}
        {!catalog && !catalogFailed ? <PageLoading /> : null}
        {catalog && !available.length ? <p className="meta">{t('No matching plugins')}</p> : null}
        {available.map(entry => {
          const expanded = open === `c:${entry.name}`
          return (
            <div key={entry.name} className="cap-row-block">
              <div className="cap-row">
                {entry.image ? <img className="plugin-picture" src={entry.image} alt="" /> : null}
                <button className="cap-row-text" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : `c:${entry.name}`)}>
                  <strong>{entry.title}</strong>
                  <span className="cap-badge">{[tierTitle(entry.tier), entry.maintainer, entry.category].filter(Boolean).join(' · ')}</span>
                  {entry.description && !expanded ? <span className="meta cap-clamp">{entry.description}</span> : null}
                </button>
                <button className="secondary" disabled={!canManage || busy === entry.name} onClick={() => install(entry)}>
                  {busy === entry.name ? t('Installing…') : t('Install')}
                </button>
              </div>
              {expanded ? (
                <div className="cap-detail">
                  {entry.description ? <p className="meta">{entry.description}</p> : null}
                  <CatalogFacts entry={entry} />
                  {entry.screenshots.length ? (
                    <div className="plugin-shots">
                      {entry.screenshots.map(src => (
                        <img key={src} src={src} alt="" />
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </section>
    </>
  )
}

/** What a catalog plugin adds and needs, and where to read about it. */
function CatalogFacts({ entry }: { entry: CatalogPlugin }) {
  const facts: [string, string[]][] = [
    [t('Tools'), entry.tools],
    [t('Hooks'), entry.hooks],
    [t('Middleware'), entry.middleware],
    [t('Keys it needs'), entry.requiresEnv],
    [t('Known issues'), entry.knownIssues]
  ]
  return (
    <>
      {entry.version ? (
        <div className="meta">
          {t('Version')} {entry.version}
        </div>
      ) : null}
      {facts.map(([title, list]) =>
        list.length ? (
          <div key={title} className="meta">
            {title}: {list.join(', ')}
          </div>
        ) : null
      )}
      {entry.docs || entry.repo ? (
        <div className="pset-actions">
          {entry.docs ? (
            <a className="link" href={entry.docs} target="_blank" rel="noreferrer">
              {t('Documentation')}
            </a>
          ) : null}
          {entry.repo ? (
            <a className="link" href={entry.repo} target="_blank" rel="noreferrer">
              {t('Source')}
            </a>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
