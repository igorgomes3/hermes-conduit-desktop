/**
 * A Hermes Desktop plugin's pane, as a tab of the side panel beside a chat
 * (plugins/panes.ts). The plugin draws inside; the head, the tabs and Close
 * are Conduit's, as on the panel's own tabs.
 */
import { useEffect, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { $shownPane, type PluginPane } from '../plugins/panes'
import { PluginPiece } from './PluginPiece'

export function PluginPanePanel({ pane, tabs, onClose }: { pane: PluginPane; tabs?: ReactNode; onClose: () => void }) {
  // `host.paneVisibility`: this pane is on screen for as long as it is drawn here.
  useEffect(() => {
    $shownPane.set(pane.key)
    return () => {
      if ($shownPane.get() === pane.key) $shownPane.set(null)
    }
  }, [pane.key])
  return (
    <aside className="ws-panel plugin-pane" aria-label={pane.title} data-plugin-pane={pane.key}>
      {tabs}
      <div className="ws-head">
        <span className="codicon codicon-extensions plugin-pane-mark" aria-hidden="true" />
        <span className="ws-title" title={pane.title}>
          {pane.title}
        </span>
        <span className="spacer" />
        <button className="staged-remove" aria-label={t('Close')} title={t('Close')} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="plugin-pane-body">
        <PluginPiece pluginId={pane.pluginId} pieceKey={pane.key} render={pane.render} what="its pane" />
      </div>
    </aside>
  )
}
