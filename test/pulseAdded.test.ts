import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkDesktopCards, withSpokenCards } from '../src/renderer/src/state/desktopCards'
import { withoutBoardLines } from '../src/renderer/src/state/media'
import { plainLine, previewText } from '../src/renderer/src/state/text'
import { isPulseAddedLine, pulseAdded, pulseAddedText, withPulseAddedSaid } from '../src/renderer/src/state/pulseAdded'
import { briefFoldKey, clearedTitle, foldBrief, foldsAway, isPutAwayByCalendar, readFoldedBriefs, type PulseCard } from '../src/renderer/src/state/pulse'

const line = ({ node }: { node?: { properties?: Record<string, unknown> } }) =>
  createElement('span', { className: 'pulse-added-line' }, `${node?.properties?.dataAt}|${node?.properties?.dataError}`)
const card = () => createElement('span', { className: 'desktop-card' })
const html = (text: string) =>
  renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkDesktopCards], components: { 'pulse-added': line, 'desktop-card': card } as object }, text)
  )

describe('the line for something added to Pulse (phone issue 4193)', () => {
  it('reads the plugin’s line: an id with a time, or why not', () => {
    expect(pulseAdded({ id: '12', at: '1796720400' })).toEqual({ at: 1796720400000 })
    expect(pulseAdded({ error: 'pulse_off' })).toEqual({ error: 'pulse_off' })
    expect(pulseAdded({ id: 'x', at: '1796720400' })).toBeNull()
    expect(pulseAdded({ id: '12' })).toBeNull()
    expect(pulseAdded({ id: '12', at: '0' })).toBeNull()
  })

  it('says when it comes up, the date too past this week, and only that it was added once the time passed', () => {
    const now = new Date(2026, 11, 8, 12).getTime()
    const tomorrow = pulseAddedText({ at: new Date(2026, 11, 9, 9).getTime() }, now, 'en-US')
    expect(tomorrow).toMatch(/^Added to Pulse\. It comes up Wednesday.*9:00.*\.$/)
    expect(tomorrow).not.toMatch(/December/)
    expect(pulseAddedText({ at: new Date(2026, 11, 24, 9).getTime() }, now, 'en-US')).toMatch(/Thursday.*December 24.*9:00/)
    expect(pulseAddedText({ at: now - 1000 }, now, 'en-US')).toBe('Added to Pulse.')
  })

  it('says why Pulse didn’t take it', () => {
    expect(pulseAddedText({ error: 'pulse_off' })).toBe('Not added to Pulse: Pulse is off.')
    expect(pulseAddedText({ error: 'reminders_off' })).toBe('Not added to Pulse: its memory or follow-ups are off.')
    expect(pulseAddedText({ error: 'past' })).toBe('Not added to Pulse: that time has passed.')
    expect(pulseAddedText({ error: 'too_far' })).toBe('Not added to Pulse: that’s more than a year away.')
    expect(pulseAddedText({ error: 'unavailable' })).toBe('Not added to Pulse.')
  })

  it('draws the line in the reply, and a malformed one as any other directive', () => {
    expect(html('On it.\n\n::conduit-pulse{id="12" at="1796720400"}')).toContain('<span class="pulse-added-line">1796720400000|</span>')
    expect(html('::conduit-pulse{error="past"}')).toContain('<span class="pulse-added-line">|past</span>')
    expect(html('::conduit-pulse{id="x" at="1"}')).toContain('desktop-card')
    // An example in a code span stays text.
    expect(html('`::conduit-pulse{error="past"}`')).not.toContain('pulse-added-line')
  })

  it('stays out of what leaves the transcript and of speech', () => {
    expect(withoutBoardLines('On it.\n\n::conduit-pulse{id="12" at="1796720400"}')).toBe('On it.')
    expect(withoutBoardLines('```\n::conduit-pulse{error="past"}\n```')).toBe('```\n::conduit-pulse{error="past"}\n```')
    expect(isPulseAddedLine('> ::conduit-pulse{error="past"}')).toBe(false)
    expect(isPulseAddedLine('Write ::conduit-pulse{error="past"} to say so')).toBe(false)
    // One drawn as a card (no id with a time) or as code (indented) stays in what's copied, as the chat shows it.
    expect(withoutBoardLines('::conduit-pulse{id="x" at="1"}')).toBe('::conduit-pulse{id="x" at="1"}')
    expect(isPulseAddedLine('    ::conduit-pulse{error="past"}')).toBe(false)
    // A notification says the reply's words, not the line.
    expect(plainLine('On it.\n\n::conduit-pulse{id="12" at="1796720400"}')).toBe('On it.')
    expect(plainLine('::conduit-pulse{error="past"}')).toBe('')
    // The chat list's preview, folded onto one line by the dashboard and maybe cut: what the line says, as the phone's.
    expect(previewText('On it. ::conduit-pulse{id="12" at="1796720400"}')).toBe('On it. Added to Pulse.')
    expect(previewText('On it.\n\n::conduit-pulse{error="past"}')).toBe('On it. Not added to Pulse.')
    expect(previewText('On it. ::conduit-pulse{id="12" at="17967')).toBe('On it. Added to Pulse.')
    // One the chat draws as a card (no id with a time) or as code stays as written; only a cut-off tail is read loosely (issue 1485).
    expect(previewText('See ::conduit-pulse{id="x" at="1"}')).toBe('See ::conduit-pulse{id="x" at="1"}')
    expect(previewText('Write `::conduit-pulse{error="past"}` to say so')).toBe('Write `::conduit-pulse{error="past"}` to say so')
    expect(previewText('On it. ::conduit-pulse{error="pa')).toBe('On it. Not added to Pulse.')
    // Cut inside the line's name, before its brace: nothing of it stays.
    expect(previewText('On it. ::conduit-pulse')).toBe('On it.')
    expect(previewText('On it. ::conduit-pu…')).toBe('On it.')
    // Among a line's words the chat draws it as the line, so Copy leaves it out too.
    expect(withoutBoardLines('On it. ::conduit-pulse{id="12" at="1796720400"} More soon.')).toBe('On it. More soon.')
    // Indented into a code block, it is an example and Copy keeps it (#1497 review).
    expect(withoutBoardLines('Like this:\n\n    ::conduit-pulse{error="past"}')).toBe('Like this:\n\n    ::conduit-pulse{error="past"}')
    expect(withoutBoardLines('Write `::conduit-pulse{error="past"}` to say so')).toBe('Write `::conduit-pulse{error="past"}` to say so')
    expect(withoutBoardLines('See ::conduit-pulse{id="x" at="1"} here')).toBe('See ::conduit-pulse{id="x" at="1"} here')
    // A copied attribute name in capitals is drawn as a card, so it stays in what's copied.
    expect(isPulseAddedLine('::conduit-pulse{ID="12" AT="1796720400"}')).toBe(false)
    expect(withSpokenCards('On it. ::conduit-pulse{id="12" at="1796720400"}')).toBe('On it. ')
  })

  it('says the line only where the chat draws it in a preview', () => {
    // A closed directive drawn as a card (no code, and no id with a time) isn't the line: the preview keeps it as it reads.
    expect(previewText('On it. ::conduit-pulse{id="x" at="1"}')).toBe('On it. ::conduit-pulse{id="x" at="1"}')
    // A body the chat's parser doesn't read (whole `key="value"` pairs only) is a card too, not the line.
    expect(previewText('On it. ::conduit-pulse{error="past" oops}')).toBe('On it. ::conduit-pulse{error="past" oops}')
    // One in a code span is an example there, as in the reply.
    expect(previewText('Example: `a ::conduit-pulse{id="12" at="1796720400"}` there')).toBe('Example: `a ::conduit-pulse{id="12" at="1796720400"}` there')
    // So is one in a quote, which the reply keeps as text.
    expect(previewText('> ::conduit-pulse{error="past"}')).toBe('> ::conduit-pulse{error="past"}')
    // A preview cut exactly at the directive, before its brace, leaves no fragment in the list line.
    expect(previewText('On it. ::conduit-pulse')).toBe('On it.')
    // A tail cut inside the body keeps the loose reading, as before.
    expect(previewText('On it. ::conduit-pulse{error="pa')).toBe('On it. Not added to Pulse.')
  })

  it('reads a `|` as a table only where the chat draws one, and a span or fence that opened above the line', () => {
    // A `|` in prose is not a table (media.ts's `tableLines`): the line is still said.
    expect(previewText('Choose `a | b`, done. ::conduit-pulse{id="12" at="1796720400"}')).toBe('Choose `a | b`, done. Added to Pulse.')
    // A real table's cell keeps the directive, as the chat keeps it.
    expect(previewText('| Step | When |\n| --- | --- |\n| One | ::conduit-pulse{id="12" at="1796720400"} |')).toContain(
      '::conduit-pulse{id="12" at="1796720400"}'
    )
    // A code span that opened on an earlier line of the paragraph keeps it too: the chat draws one across a soft break.
    expect(previewText('Use `cmd\n::conduit-pulse{error="past"}`')).toBe('Use `cmd ::conduit-pulse{error="past"}`')
    // A fence is closed only by its own marker, at least as long: `~~~` does not close a ``` fence.
    expect(previewText('```\n::conduit-pulse{error="past"}\n~~~')).toContain('::conduit-pulse{error="past"}')
    // An indented ``` is an indented code line, not a fence: the line after it is a paragraph, so it is said.
    expect(previewText('Before.\n    ```\n::conduit-pulse{error="past"}')).toBe('Before. ``` Not added to Pulse.')
    // A preview cut at the bare name with trailing whitespace leaves nothing either (the fold's whitespace is dropped).
    expect(withPulseAddedSaid('On it. ::conduit-pulse ')).toBe('On it. ')
    expect(previewText('On it. ::conduit-pulse ')).toBe('On it.')
  })
})

const base = { id: 7, kind: 'followup', doneBy: '', createdAt: 1000 } as unknown as PulseCard

describe('cards Pulse put away following the calendar (notifier issue 1334)', () => {
  it('says what happened rather than Done', () => {
    expect(clearedTitle({ ...base, doneAt: 5, doneBy: 'moved' })).toBe('The day changed')
    expect(clearedTitle({ ...base, doneAt: 5, doneBy: 'calendar' })).toBe('No longer on the calendar')
    expect(clearedTitle({ ...base, doneAt: 5, doneBy: 'pulse' })).toBe('Done, seen in the chat')
    expect(isPutAwayByCalendar({ ...base, doneAt: 5, doneBy: 'moved' })).toBe(true)
    expect(isPutAwayByCalendar({ ...base, doneAt: 5, doneBy: 'user' })).toBe(false)
  })
})

describe('the morning brief folds (phone issue 4139)', () => {
  it('only the brief folds, and a fold is kept for that brief', () => {
    const kept = new Map<string, string>()
    const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    const brief = { ...base, kind: 'brief' } as PulseCard
    expect(foldsAway(brief)).toBe(true)
    expect(foldsAway(base)).toBe(false)
    expect(readFoldedBriefs(store)).toEqual([])
    expect(foldBrief(briefFoldKey(brief), true, store)).toEqual(['7:1000'])
    expect(readFoldedBriefs(store)).toEqual(['7:1000'])
    // The same id come at another time (another host's, or back as new) is open.
    expect(readFoldedBriefs(store)).not.toContain(briefFoldKey({ ...brief, createdAt: 2000 }))
    // Another host's brief with the same id, made the same second, is open too.
    expect(briefFoldKey(brief, 'https://a.example')).not.toBe(briefFoldKey(brief, 'https://b.example'))
    expect(foldBrief(briefFoldKey(brief, 'https://a.example'), true, store)).toHaveLength(2)
    expect(readFoldedBriefs(store)).not.toContain(briefFoldKey(brief, 'https://b.example'))
    foldBrief(briefFoldKey(brief, 'https://b.example'), true, store)
    expect(foldBrief(briefFoldKey(brief, 'https://a.example'), false, store)).toEqual(['7:1000', briefFoldKey(brief, 'https://b.example')])
    expect(foldBrief(briefFoldKey(brief, 'https://b.example'), false, store)).toEqual(['7:1000'])
    expect(foldBrief(briefFoldKey(brief), false, store)).toEqual([])
    kept.set('conduit.pulse.foldedBriefs.v1', 'not json')
    expect(readFoldedBriefs(store)).toEqual([])
  })
})
