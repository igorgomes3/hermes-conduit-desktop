import { type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import { SETTINGS_GROUPS, SETTINGS_PAGES, type SettingsPage } from '../state/settingsIndex'
import { Icon, type IconName } from './icons'

type PageId = Exclude<SettingsPage, 'main'>

/** Each page's mark in the sidebar. */
const PAGE_ICONS: Record<PageId, IconName> = {
  chat: 'chats',
  voice: 'mic',
  calls: 'phone',
  keys: 'bolt',
  models: 'star',
  memory: 'branch',
  capabilities: 'puzzle',
  workspace: 'shield',
  vault: 'lock',
  advanced: 'settings',
  pulse: 'pulse',
  browser: 'globe',
  multiplayer: 'bots',
  directory: 'link',
  appearance: 'image',
  notifications: 'bell',
  windows: 'window',
  updates: 'refresh',
  connection: 'server',
  plugin: 'code',
  usage: 'clock',
  help: 'file',
  iphone: 'linked'
}

/** Up and Down walk the sidebar's buttons, Home and End go to either end. */
function walk(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0) return
  e.preventDefault()
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
  buttons[next]?.focus()
}

/**
 * Settings' sidebar (desktop#1054): the six groups of Settings home, each
 * page a row that opens it in the pane beside, the open one marked. While a
 * search holds words, only the pages with a match show, each with how many,
 * and none is marked while the results show.
 */
export function SettingsNav({
  page,
  shown,
  disabled,
  matches,
  connection,
  onOpen,
  onEditProfile,
  plugins = [],
  pluginOpen = null,
  onOpenPlugin
}: {
  /** The page in the pane, or null while a search's results are there. */
  page: PageId | null
  /** Whether a page has a row here at all (People's pages need the plugin's Links or directory). */
  shown: (page: PageId) => boolean
  /** Why a page can't open now, or null. */
  disabled: (page: PageId) => string | null
  /** While searching: each page's count of results. */
  matches: ReadonlyMap<PageId, number> | null
  connection: 'open' | 'connecting' | 'closed'
  onOpen: (page: PageId) => void
  /** How Hermes works' Edit profile: the profile in use, in Edit Bot; off while there's none to edit. */
  onEditProfile?: () => void
  /** The settings pages Hermes Desktop plugins registered, listed last; none while a search's results show. */
  plugins?: readonly { key: string; title: string; icon: string }[]
  /** The plugin page in the pane, by its key. */
  pluginOpen?: string | null
  onOpenPlugin?: (key: string) => void
}) {
  const groups = SETTINGS_GROUPS.map(group => ({
    title: group.title(),
    pages: group.pages.filter(id => shown(id) && (!matches || (matches.get(id) ?? 0) > 0))
  })).filter(group => group.pages.length > 0)
  const connectionLabel = connection === 'open' ? t('Connected') : connection === 'connecting' ? t('Connecting…') : t('Not connected')
  return (
    <nav className="settings-nav-groups" aria-label={t('Settings')} onKeyDown={walk}>
      {groups.map(group => (
        <section key={group.title} className="settings-nav-group">
          <h2>{group.title}</h2>
          <ul>
            {group.pages.map(id => {
              const why = disabled(id)
              const count = matches?.get(id)
              const row = (
                <li key={id}>
                  <button
                    className="settings-nav-item"
                    aria-current={page === id ? 'page' : undefined}
                    disabled={why !== null}
                    title={why ?? SETTINGS_PAGES[id].detail()}
                    onClick={() => onOpen(id)}
                  >
                    <Icon name={PAGE_ICONS[id]} />
                    <span className="settings-nav-label">{SETTINGS_PAGES[id].title()}</span>
                    {count ? (
                      <span className="settings-nav-count" aria-label={t('Matching settings: {count}', { count: String(count) })}>
                        {count}
                      </span>
                    ) : id === 'connection' ? (
                      <span className={`settings-nav-status ${connection}`} role="img" aria-label={connectionLabel} title={connectionLabel} />
                    ) : null}
                  </button>
                </li>
              )
              // Edit profile after Models & providers, as the phone's How Hermes works has it; it opens Edit Bot.
              if (id !== 'models' || matches) return row
              return [
                row,
                <li key="edit-profile">
                  <button
                    className="settings-nav-item"
                    disabled={!onEditProfile}
                    title={onEditProfile || connection === 'open' ? t('Edit profile') : t('Not connected to Hermes.')}
                    onClick={onEditProfile}
                  >
                    <Icon name="smile" />
                    <span className="settings-nav-label">{t('Edit profile')}</span>
                  </button>
                </li>
              ]
            })}
          </ul>
        </section>
      ))}
      {plugins.length && !matches ? (
        <section className="settings-nav-group" data-plugin-settings-nav>
          <h2>{t('Plugins')}</h2>
          <ul>
            {plugins.map(each => (
              <li key={each.key}>
                <button className="settings-nav-item" aria-current={pluginOpen === each.key ? 'page' : undefined} onClick={() => onOpenPlugin?.(each.key)}>
                  {each.icon ? <span className={`codicon codicon-${each.icon} settings-nav-codicon`} aria-hidden="true" /> : <Icon name="puzzle" />}
                  <span className="settings-nav-label">{each.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </nav>
  )
}
