/**
 * A Hermes Desktop plugin's settings page (`ctx.registerSettingsPage`), in
 * Conduit's Settings pane: its title, its sub-pages as a strip of buttons,
 * and the page the plugin draws.
 */
import { t } from '@shared/i18n'
import type { PluginSettingsEntry } from '../plugins/settingsPages'
import { PluginPiece } from './PluginPiece'

export function PluginSettingsPage({ entry, sub, onSub }: { entry: PluginSettingsEntry; sub: string; onSub: (id: string) => void }) {
  const child = entry.children.find(each => each.id === sub) ?? null
  return (
    <div className="pset plugin-settings-page" data-plugin-settings={entry.pluginId}>
      <div className="pulse-head">
        <h1>{entry.title}</h1>
      </div>
      <p className="meta">{t('Settings of the {name} plugin, drawn by the plugin.', { name: entry.pluginId })}</p>
      {entry.children.length ? (
        <div className="segmented wraps plugin-settings-tabs" role="group" aria-label={entry.title}>
          <button aria-pressed={!child} onClick={() => onSub('')}>
            {t('General')}
          </button>
          {entry.children.map(each => (
            <button key={each.id} aria-pressed={child?.id === each.id} onClick={() => onSub(each.id)}>
              {each.title}
            </button>
          ))}
        </div>
      ) : null}
      <section className="pset-section">
        <PluginPiece pluginId={entry.pluginId} pieceKey={`${entry.key}/${child?.id ?? ''}`} render={child ? child.render : entry.render} what="its settings page" />
      </section>
    </div>
  )
}
