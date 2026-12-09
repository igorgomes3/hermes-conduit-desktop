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
/**
 * A preview cut exactly at the directive, before its brace, with or without the whitespace the fold leaves behind.
 * A reply that genuinely ends with those bare words loses them too: nothing tells a cut from real text, the same
 * trade-off as a cut inside the name.
 */
const PULSE_CUT = /(^|\s)::conduit-pulse\s*$/
/** A preview cut inside the line's name, before its brace. */
const PULSE_NAME_CUT = /(^|\s)::conduit-(?:p(?:u(?:l(?:s(?:e)?)?)?)?)?…?\s*$/
/** A closed directive's body as the chat's own parser reads it (desktopCards.ts's `DIRECTIVE`): whole `key="value"` pairs only. */
const CLOSED_BODY = /^(?:\s*[A-Za-z_][\w-]*="[^"\n]*")+\s*$/
/** A Markdown table's rule line, as media.ts's `TABLE_RULE`: a table's header only counts with one under it. */
const TABLE_RULE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/

/** The text on the directive's own line, before it: `at` is the directive's own start. */
const lineBefore = (text: string, at: number) => text.slice(text.lastIndexOf('\n', at - 1) + 1, at)

/** An open code fence above this line, as the chat draws one: closed only by its own character, in a run at least as long. */
const inFence = (text: string, at: number) => {
  let fence: string | null = null
  for (const line of text.slice(0, text.lastIndexOf('\n', at - 1) + 1).split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
    } else if (marker) fence = marker
  }
  return fence !== null
}

/** Whether this line sits in a table cell, as the chat draws a table: its header with a rule under it, or a row under a header; a `|` in prose is not a table. */
const inTableCell = (text: string, at: number) => {
  const lines = text.split('\n')
  const row = text.slice(0, at).split('\n').length - 1
  const line = lines[row] ?? ''
  if (!line.includes('|')) return false
  // Walk up the lines of this table, while each holds a `|`: the header is the one with its rule under it.
  for (let up = row; up >= 0 && (lines[up] ?? '').includes('|'); up--)
    if (TABLE_RULE.test((lines[up + 1] ?? '').trim())) return true
  // A folded preview keeps no rule line to read: a row that starts and ends with a pipe is a cell there.
  return /^ {0,3}\|/.test(line) && /\|\s*$/.test(line)
}

/**
 * Where the paragraph around `at` starts: a code span runs across a soft line break, so the chat's span may open
 * above this line. A blank line, a fence's marker and an indented code line each end it.
 */
const paragraphStart = (text: string, at: number) => {
  const lines = text.slice(0, at).split('\n')
  // The last is the directive's own line so far: it ends the paragraph rather than breaking it.
  lines.pop()
  let start = 0
  let offset = 0
  for (const line of lines) {
    offset += line.length + 1
    if (!line.trim() || /^ {4,}|^\t/.test(line) || /^ {0,3}(`{3,}|~{3,})/.test(line)) start = offset
  }
  return start
}

/** Whether a code span is open where this directive starts: the chat draws one across a soft break, a run of the same length closing it. */
const inCodeSpan = (text: string, at: number) => {
  let open = 0
  for (const run of text.slice(paragraphStart(text, at), at).match(/`+/g) ?? []) {
    if (!open) open = run.length
    else if (run.length === open) open = 0
  }
  return open !== 0
}

/**
 * Whether the reply keeps a directive here as text: an open code fence, an indented code line, a quote, a table cell,
 * or an open inline code span, none of which the chat draws as the line (desktopCards.ts's `KEEPS_TEXT` and code).
 * `at` is the directive's own start, past the space or newline the match begins at.
 */
const keepsAsText = (text: string, at: number) => {
  const before = lineBefore(text, at)
  return (
    inFence(text, at) ||
    /^\s{0,3}>/.test(before) ||
    /^ {4,}/.test(before) ||
    /^\t/.test(before) ||
    inTableCell(text, at) ||
    inCodeSpan(text, at)
  )
}

/** The attribute map of the line's body, as `isPulseAddedLine` reads it. */
const attributesOf = (body: string) => {
  const attributes: Record<string, string> = {}
  for (const [, key, value] of body.matchAll(PULSE_ATTRIBUTE)) attributes[key!] = value!
  return attributes
}

/**
 * A chat list's preview with the plugin's line as the phone's preview reads it: "Added to Pulse.", or "Not added
 * to Pulse." for a refusal. The dashboard folds a reply onto one line and may cut it, so the line isn't alone here.
 * Only a directive this app draws as the line is said: one the chat draws as a card (no code, and no id with a
 * time, or a body its parser doesn't read) or as code stays as it reads, so does one in a quote, a real table's
 * cell, an indented line, or a code span or fence that opened above it, and a preview cut at the bare name, or
 * inside its name, drops it.
 */
export const withPulseAddedSaid = (text: string) => {
  if (!text.includes('::conduit-')) return text
  const said = text.replace(PULSE_SAID, (match, before: string, body: string, end: string, offset: number, whole: string) => {
    if (keepsAsText(whole, offset + before.length)) return match
    // A closed directive goes through `pulseAdded` first: one the chat draws as a card isn't the line.
    if (end === '}' && (!CLOSED_BODY.test(body) || pulseAdded(attributesOf(body)) === null)) return match
    return `${before}${/\berror=/.test(body) ? t('Not added to Pulse.') : t('Added to Pulse.')}`
  })
  const cutAtDirective = said.replace(PULSE_CUT, (match, before: string, offset: number, whole: string) =>
    keepsAsText(whole, offset + before.length) ? match : before
  )
  return cutAtDirective.replace(PULSE_NAME_CUT, (match, before: string, offset: number, whole: string) =>
    keepsAsText(whole, offset + before.length) ? match : before
  )
}
