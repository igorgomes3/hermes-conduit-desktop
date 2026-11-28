import { useEffect } from 'react'

import type { PromptRefineState } from '../state/promptRefine'

export interface PromptRefineCardProps {
  state: PromptRefineState
  onDiscard: () => void
  onTryAgain: () => void
  onAdopt: () => void
}

/** The refinement card above the composer. The draft only changes through Adopt. */
export function PromptRefineCard({ onAdopt, onDiscard, onTryAgain, state }: PromptRefineCardProps) {
  const isWorking = state.status === 'working'
  const isReady = state.status === 'ready'
  const isFailed = state.status === 'failed'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onDiscard()
    }

    window.addEventListener('keydown', onKeyDown, true)

    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onDiscard])

  const statusLabel = isWorking ? 'Refining with current model…' : isFailed ? 'Refinement failed' : 'Refined prompt ready'

  return (
    <div aria-busy={isWorking} aria-label="Prompt refinement" className="prompt-refine" data-phase={state.status} role="region">
      <div className="prompt-refine-head">
        <div className="prompt-refine-title-row">
          <span>✦ Prompt Refinement</span>
          <span aria-live="polite" className="prompt-refine-badge">
            {statusLabel}
          </span>
        </div>
        <span className="prompt-refine-hint">Draft changes only on Adopt</span>
      </div>
      {isWorking ? (
        <div className="prompt-refine-box">
          {state.refined
            ? `Regenerating refinement…\n\nPrevious suggestion:\n${state.refined}`
            : 'Rewriting your draft while preserving mentions, commands, code, and scope…'}
        </div>
      ) : null}
      {isReady ? (
        <div>
          <div className="prompt-refine-label">Refined</div>
          <div className="prompt-refine-box">{state.refined}</div>
        </div>
      ) : null}
      {isFailed ? <div className="prompt-refine-error">{state.error || 'Could not refine the prompt. Try again or discard.'}</div> : null}
      <div>
        <div className="prompt-refine-label">Original draft</div>
        <div className="prompt-refine-original">{state.original}</div>
      </div>
      <div className="prompt-refine-actions">
        <button className="prompt-refine-action" onClick={onDiscard} type="button">
          Discard
        </button>
        <button className="prompt-refine-action" disabled={isWorking} onClick={onTryAgain} type="button">
          Try again
        </button>
        <button className="prompt-refine-action prompt-refine-primary" disabled={!isReady || !state.refined} onClick={onAdopt} type="button">
          Adopt
        </button>
      </div>
    </div>
  )
}
