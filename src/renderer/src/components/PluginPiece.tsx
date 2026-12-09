/**
 * One piece a Hermes Desktop plugin draws inside a Conduit page (a settings
 * page, an Appearance card): the plugin's code in a plugin surface, with a
 * throw caught in place, so a faulty piece shows its error and the page
 * around it carries on.
 */
import { Component, type ReactNode } from 'react'
import { t } from '@shared/i18n'

export class PluginBoundary extends Component<{ name: string; what?: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    console.error(`[plugin ${this.props.name}] ${this.props.what ?? 'a piece of it'} threw`, error)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="hp-state hp-state-error" role="alert">
        <div className="hp-state-title">{t('This part of the {name} plugin stopped working', { name: this.props.name })}</div>
        <div className="hp-state-text">{this.state.error.message}</div>
        <button className="secondary" onClick={() => this.setState({ error: null })}>
          {t('Try again')}
        </button>
      </div>
    )
  }
}

function Rendered({ render }: { render: () => unknown }) {
  return <>{(render() as ReactNode) ?? null}</>
}

/** `pieceKey` changes when another piece takes the place, so one piece's error never stands for the next. */
export function PluginPiece({ pluginId, pieceKey, render, what }: { pluginId: string; pieceKey: string; render: () => unknown; what?: string }) {
  return (
    <div className="hp-surface hp-piece" data-plugin-piece={pieceKey}>
      <PluginBoundary key={pieceKey} name={pluginId} what={what}>
        <Rendered render={render} />
      </PluginBoundary>
    </div>
  )
}
