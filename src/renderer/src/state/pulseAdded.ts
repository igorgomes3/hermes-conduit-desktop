/**
 * The line that ends a reply whose turn added something to Pulse, after the
 * phone's PulseAddedLine (phone issue 4193). "@pulse" in a chat used to land
 * or vanish with nothing said either way; the plugin (0.245.0) ends the reply
 * with `::conduit-pulse{id="…" at="…"}`, or `{error="…"}` when Pulse couldn't
 * take it, for a Conduit that reports `pulse-added`, and the chat draws that
 * as one quiet line: what happened, and when it comes up.
 */
import { t } from '../../../shared/i18n'

export const PULSE_ADDED = 'conduit-pulse'

export interface PulseAdded {
  /** When it comes up (ms); undefined for a refusal. */
  at?: number
  /** Why it wasn't added (the plugin's code); undefined once added. */
  error?: string
}

/** The directive's meaning, or null for one that isn't the plugin's: no code, and no id with a time. */
export function pulseAdded(attributes: Record<string, string>): PulseAdded | null {
  const error = attributes.error?.trim()
  if (error) return { error }
  const seconds = Number(attributes.at)
  if (!/^\d+$/.test(attributes.id ?? '') || !Number.isFinite(seconds) || seconds <= 0) return null
  return { at: seconds * 1000 }
}

const dayStart = (ms: number) => {
  const day = new Date(ms)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/** The line's words: when it comes up (the day, with its date past this week, and the time), or why Pulse didn't take it. */
export function pulseAddedText(added: PulseAdded, now = Date.now(), language?: string): string {
  if (added.error) {
    switch (added.error) {
      case 'pulse_off':
        return t('Not added to Pulse: Pulse is off.')
      case 'reminders_off':
        return t('Not added to Pulse: its memory or follow-ups are off.')
      case 'past':
        return t('Not added to Pulse: that time has passed.')
      case 'too_far':
        return t('Not added to Pulse: that’s more than a year away.')
      default:
        return t('Not added to Pulse.')
    }
  }
  // Read again after its time: it came up already, so only that it was added.
  if (!added.at || added.at <= now) return t('Added to Pulse.')
  const days = Math.round((dayStart(added.at) - dayStart(now)) / 86_400_000)
  const when = new Date(added.at).toLocaleString(
    language,
    days < 7 ? { weekday: 'long', hour: 'numeric', minute: '2-digit' } : { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }
  )
  return t('Added to Pulse. It comes up {when}.', { when })
}

/** A line that is only the plugin's Pulse line, as it writes it. */
const PULSE_LINE = /^ {0,3}::conduit-pulse\{((?:\s*[A-Za-z_][\w-]*="[^"\n]*")+)\s*\}\s*$/
const PULSE_ATTRIBUTE = /([A-Za-z_][\w-]*)="([^"\n]*)"/g

/**
 * Whether `line` is the plugin's Pulse line and nothing else: never one in a quote, which starts with `>`, one
 * indented into a code block, or one this app wouldn't draw as the line (no code, and no id with a time), which
 * stays in what's copied as it stays in the chat.
 */
export function isPulseAddedLine(line: string): boolean {
  if (!line.includes('::conduit-pulse{')) return false
  const body = PULSE_LINE.exec(line)?.[1]
  if (!body) return false
  return pulseAdded(attributesIn(body)) !== null
}

/** `text` without the plugin's Pulse line, for a line of plain words (a notification, a chat list's preview). */
export const withoutPulseAddedLines = (text: string) =>
  text.includes('::conduit-pulse{')
    ? text
        .split('\n')
        .filter(line => !isPulseAddedLine(line))
        .join('\n')
    : text

/** The plugin's line among a line's words, as the reply's renderer reads a directive (desktopCards.ts DIRECTIVE). */
const PULSE_AMONG_WORDS = /(^|\s)::conduit-pulse\{((?:\s*[A-Za-z_][\w-]*="[^"\n]*")+\s*)\}/g

const attributesIn = (body: string) => {
  const attributes: Record<string, string> = {}
  for (const [, key, value] of body.matchAll(PULSE_ATTRIBUTE)) attributes[key!] = value!
  return attributes
}

/**
 * `line` without a Pulse line written among its words, which the reply draws as the line too (issue 1485): one
 * in a code span, on a line indented into a code block, or one this app wouldn't draw as the line, stays.
 */
export function withoutPulseAddedAmongWords(line: string): string {
  if (!line.includes('::conduit-pulse{') || /^(?: {4}|\t)/.test(line)) return line
  return line.replace(PULSE_AMONG_WORDS, (whole: string, before: string, body: string, index: number) => {
    const ticks = (line.slice(0, index).match(/`/g) ?? []).length
    if (ticks % 2 === 1 && line.indexOf('`', index) >= 0) return whole
    return pulseAdded(attributesIn(body)) ? before : whole
  })
}

/** The plugin's line wherever a folded preview has it: after the reply's words on one line, or cut off before its end. */
const PULSE_SAID = /(^|\s)::conduit-pulse\{([^{}\n]*)(\}|$)/g
/** A preview cut inside the line's name, before its brace. */
const PULSE_NAME_CUT = /(^|\s)::conduit-(?:p(?:u(?:l(?:s(?:e)?)?)?)?)?…?\s*$/

/**
 * A chat list's preview with the plugin's line as the phone's preview reads it: "Added to Pulse.", or "Not added
 * to Pulse." for a refusal. The dashboard folds a reply onto one line and may cut it, so the line isn't alone here.
 * A whole one the chat wouldn't draw as the line (no code, and no id with a time) and one in a code span stay as
 * written (issue 1485); only a cut-off tail is read loosely.
 */
export const withPulseAddedSaid = (text: string) =>
  text.includes('::conduit-')
    ? text
        .split(/(`[^`\n]*`)/)
        .map((part, i, parts) => {
          if (i % 2) return part
          const said = part.replace(PULSE_SAID, (whole: string, before: string, body: string, end: string) => {
            if (!end) return `${before}${/\berror=/.test(body) ? t('Not added to Pulse.') : t('Added to Pulse.')}`
            const added = pulseAdded(attributesIn(body))
            return added ? `${before}${added.error ? t('Not added to Pulse.') : t('Added to Pulse.')}` : whole
          })
          return i === parts.length - 1 ? said.replace(PULSE_NAME_CUT, '$1') : said
        })
        .join('')
    : text
