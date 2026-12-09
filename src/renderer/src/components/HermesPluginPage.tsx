/**
 * A page a Hermes Desktop plugin registered (`ROUTES_AREA`), drawn where a
 * section's page goes. The plugin's code draws it; a throw inside it is
 * caught here, so a faulty plugin shows its error in place of its page and
 * never takes the window down.
 */
import { Component, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { $contributions, routeFor, type Contribution } from '../plugins/contributions'
import { $notices, useValue } from '../plugins/sdk'

class Boundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    console.error(`[plugin ${this.props.name}] its page threw`, error)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="hp-state hp-state-error" role="alert">
        <div className="hp-state-title">{t('This plugin’s page stopped working')}</div>
        <div className="hp-state-text">{this.state.error.message}</div>
        <button className="secondary" onClick={() => this.setState({ error: null })}>
          {t('Try again')}
        </button>
      </div>
    )
  }
}

function Rendered({ route }: { route: Contribution }) {
  return <>{(route.render?.() as ReactNode) ?? null}</>
}

export function HermesPluginPage({ path }: { path: string }) {
  const all = useValue($contributions)
  const notices = useValue($notices)
  const route = routeFor(all, path)
  return (
    <main className="hp-page" data-plugin-page={route?.pluginId ?? ''}>
      {route ? (
        <Boundary key={route.id} name={route.pluginId}>
          <Rendered route={route} />
        </Boundary>
      ) : (
        <div className="hp-state hp-state-empty">
          <div className="hp-state-title">{t('This plugin page is not available')}</div>
          <div className="hp-state-text">{t('Its plugin is turned off or did not load. Plugins are in Settings > Skills & tools > Plugins.')}</div>
        </div>
      )}
      {notices.length ? (
        <div className="hp-notices" role="status">
          {notices.map(notice => (
            <div key={notice.id} className={`hp-notice hp-notice-${notice.kind}`}>
              {notice.message}
            </div>
          ))}
        </div>
      ) : null}
    </main>
  )
}
