import { useEffect, useState } from 'react'
import { locale } from '@shared/i18n'
import { clockText, spanText } from '../state/runs'

/**
 * Whole seconds since `since`, counted here once a second, so only the
 * number redraws and never the row around it (the phone's timer counts on
 * its own too). A start ahead of this clock (the host's) reads as zero.
 */
export function useElapsed(since: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [since])
  return Math.max(0, Math.floor((now - since) / 1000))
}

/**
 * A count that ticks while its step or turn runs (issue 1456): "12s" beside
 * a step, as its settled time reads, or "0:12" on the status line, as the
 * phone's working line. A timer is never read out as it ticks: the
 * transcript around it is a live region.
 */
export function Elapsed({ since, face = 'span' }: { since: number; face?: 'span' | 'clock' }) {
  const seconds = useElapsed(since)
  const text = face === 'clock' ? clockText(seconds) : spanText(seconds, locale())
  return text ? (
    <span className="time elapsed" role="timer" aria-live="off">
      {text}
    </span>
  ) : null
}
