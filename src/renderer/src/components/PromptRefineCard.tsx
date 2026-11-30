import { useEffect } from 'react'
import { t } from '@shared/i18n'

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
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return
      // Only the card and its composer own this Escape: anywhere else it belongs to Stop, a sheet or the page.
      const active = document.activeElement
      if (!(active instanceof Element) || !active.closest('.prompt-refine, .composer')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onDiscard()
    }

    window.addEventListener('keydown', onKeyDown, true)

    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onDiscard])

  const statusLabel = isWorking ? t('Refining…') : isFailed ? t('Refinement failed') : t('Refined prompt ready')

  return (
    <div aria-busy={isWorking} aria-label={t('Prompt Refinement')} className="prompt-refine" data-phase={state.status} role="region">
      <div className="prompt-refine-head">
        <div className="prompt-refine-title-row">
          <span>✦ {t('Prompt Refinement')}</span>
          <span aria-live="polite" className="prompt-refine-badge">
            {statusLabel}
          </span>
        </div>
        <span className="prompt-refine-hint">{t('Draft changes only on Adopt')}</span>
      </div>
      {isWorking ? (
        <div className="prompt-refine-box">
          {state.refined
            ? `${t('Regenerating refinement…')}\n\n${t('Previous suggestion:')}\n${state.refined}`
            : t('Rewriting your draft while preserving mentions, commands, code, and scope…')}
        </div>
      ) : null}
      {isReady ? (
        <div>
          <div className="prompt-refine-label">{t('Refined')}</div>
          <div className="prompt-refine-box">{state.refined}</div>
        </div>
      ) : null}
      {isFailed ? <div className="prompt-refine-error">{state.error || t('Could not refine the prompt. Try again or discard.')}</div> : null}
      <div>
        <div className="prompt-refine-label">{t('Original draft')}</div>
        <div className="prompt-refine-original">{state.original}</div>
      </div>
      <div className="prompt-refine-actions">
        <button className="prompt-refine-action" onClick={onDiscard} type="button">
          {t('Discard')}
        </button>
        <button className="prompt-refine-action" disabled={isWorking} onClick={onTryAgain} type="button">
          {t('Try again')}
        </button>
        <button className="prompt-refine-action prompt-refine-primary" disabled={!isReady || !state.refined} onClick={onAdopt} type="button">
          {t('Adopt')}
        </button>
      </div>
    </div>
  )
}
