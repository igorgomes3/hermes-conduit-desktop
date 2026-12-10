/**
 * The spots of Conduit's composer and chat list rows where a Hermes Desktop
 * plugin draws (plugins/composerPieces.ts). Each piece is the plugin's own
 * code in a plugin surface. A piece that throws is left out, with the error
 * in the console: these sit inside rows and beside the message box, where a
 * notice per piece would crowd out what the user came for.
 */
import { Component, type ReactNode } from 'react'
import { $contributions } from '../plugins/contributions'
import { attachmentSources, composerPieces, sessionRowPieces, type ComposerSlot, type SessionRowSlot } from '../plugins/composerPieces'
import { useValue } from '../plugins/sdk'

class Quiet extends Component<{ name: string; what: string; /** The piece's render: another one in its place gets a fresh try. */ of: unknown; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  componentDidUpdate(before: { of: unknown }) {
    if (this.state.failed && before.of !== this.props.of) this.setState({ failed: false })
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error) {
    console.error(`[plugin ${this.props.name}] ${this.props.what} threw`, error)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function Drawn({ render }: { render: () => unknown }) {
  return <>{(render() as ReactNode) ?? null}</>
}

/** One spot of the composer. Nothing is drawn, not even the spot, while no plugin has a piece for it. */
export function PluginComposerSlot({ slot }: { slot: ComposerSlot }) {
  const pieces = composerPieces(useValue($contributions), slot)
  if (!pieces.length) return null
  const Tag = slot === 'leading' || slot === 'actions' ? 'span' : 'div'
  return (
    <Tag className={`hp-surface plugin-composer-slot plugin-composer-${slot}`} data-plugin-composer={slot}>
      {pieces.map(piece => (
        <Quiet key={piece.key} name={piece.pluginId} what={`its composer piece (${slot})`} of={piece.render}>
          <Drawn render={piece.render} />
        </Quiet>
      ))}
    </Tag>
  )
}

/** The buttons for what plugins add to Hermes Desktop's attach menu. `onInsert` puts words in the draft. */
export function PluginAttachButtons({ disabled, onInsert }: { disabled?: boolean; onInsert: (text: string) => void }) {
  const sources = attachmentSources(useValue($contributions))
  return (
    <>
      {sources.map(source => (
        <button
          key={source.key}
          className="attach plugin-attach"
          aria-label={source.label}
          title={source.label}
          disabled={disabled}
          data-plugin-attach={source.key}
          onClick={() => {
            try {
              void Promise.resolve(source.run({ insertText: words => (typeof words === 'string' && words ? onInsert(words) : undefined) })).catch(error => console.error(`[plugin ${source.pluginId}] its attachment source failed`, error))
            } catch (error) {
              console.error(`[plugin ${source.pluginId}] its attachment source threw`, error)
            }
          }}
        >
          <span className={`codicon codicon-${source.icon}`} aria-hidden="true" />
        </button>
      ))}
    </>
  )
}

/** A chat row's decorations from plugins, before its title or after it. `sessionId` is the chat's durable id. */
export function PluginRowSlot({ slot, sessionId }: { slot: SessionRowSlot; sessionId: string }) {
  const pieces = sessionRowPieces(useValue($contributions), slot)
  if (!pieces.length) return null
  return (
    <span className={`hp-surface plugin-row-slot plugin-row-${slot}`} data-plugin-row={slot}>
      {pieces.map(piece => (
        <Quiet key={piece.key} name={piece.pluginId} what="its chat row piece" of={piece.render}>
          <Drawn render={() => piece.render({ sessionId })} />
        </Quiet>
      ))}
    </span>
  )
}
