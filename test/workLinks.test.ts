import { describe, expect, it } from 'vitest'
import { landsWithBots, linkNamedRefs, linkSessionRefs, opensInWorkPanel, sessionInLink, splitWorkLinks, workLinkTarget } from '../src/renderer/src/state/workLinks'

const W19 = 'conduit://session/20261120_165155_a24bea?profile=zhongli'

describe('work links', () => {
  it('opens the listed workstream when the link has a miscopied id', () => {
    const good = 'local-8e11e4767d55f0ce9692dc3ea839017b33e4848fa899f893153eceebc4ef66c1'
    const bad = 'local-8e11e4767d55f0ce9692dc3ea899f893153eceebc4ef66c1'
    const [link] = splitWorkLinks(`In motion: [Open W32](conduit://session/${bad}) @session:${bad}`)?.links ?? []
    expect(link?.sessionId).toBe(bad)
    expect(workLinkTarget(link!, { sessionId: good })).toEqual({ sessionId: good, profile: undefined })
    expect(workLinkTarget(link!, undefined)).toEqual({ sessionId: bad, profile: undefined })
    expect(workLinkTarget(link!, { sessionId: '' })).toEqual({ sessionId: bad, profile: undefined })
    // A link written for a saved dashboard opens as written: this list may be another dashboard's (notifier issue 1164).
    const far = splitWorkLinks(`[Open W32](conduit://session/${bad}?profile=nahida&dashboard=8F6B2C1E-0A3D-4E5F-9A7B-1C2D3E4F5A6B)`)?.links[0]
    expect(far?.dashboard).toBe('8F6B2C1E-0A3D-4E5F-9A7B-1C2D3E4F5A6B')
    expect(workLinkTarget(far!, { sessionId: good })).toEqual({ sessionId: bad, profile: 'nahida' })
  })

  it('lifts a work link and its own @session reference out of the reply', () => {
    const text = `PR #14 is merged and deployed. Open W19 [Open W19](${W19}) @session:zhongli/20261120_165155_a24bea`
    const split = splitWorkLinks(text.replace('Open W19 [', '['))
    expect(split).toEqual({
      text: 'PR #14 is merged and deployed.',
      links: [{ ref: 'W19', sessionId: '20261120_165155_a24bea', profile: 'zhongli' }]
    })
  })

  it('keeps a reference to another session, and the parentheses around a lone link go', () => {
    const split = splitWorkLinks(`Started it (see [W7: Provision the LXC](${W19})). Earlier: @session:zhongli/other_1.`)
    expect(split?.links.map(l => l.ref)).toEqual(['W7'])
    expect(split?.text).toBe('Started it (see W7). Earlier: @session:zhongli/other_1.')
    expect(splitWorkLinks(`Done ([Open W3](${W19})).`)?.text).toBe('Done.')
  })

  it('leaves a link’s ref where a sentence reads through it, and the card (desktop 1519)', () => {
    const sent = splitWorkLinks(`I sent the fix to [Open W53](${W19}) @session:zhongli/20261120_165155_a24bea.`)
    expect(sent).toEqual({ text: 'I sent the fix to W53.', links: [{ ref: 'W53', sessionId: '20261120_165155_a24bea', profile: 'zhongli' }] })
    expect(splitWorkLinks(`- Kai took it: [W8 — Rotate keys](${W19}) and is on it.`)?.text).toBe('- Kai took it: W8 and is on it.')
    // Alone on its line or in a list item, after a full stop, in its own "(…)", or beside its ref named in the words: card only.
    expect(splitWorkLinks(`Handed off.\n\n- [Open W53](${W19})`)?.text).toBe('Handed off.\n\n-')
    expect(splitWorkLinks(`Handed off. [Open W53](${W19})`)?.text).toBe('Handed off.')
    expect(splitWorkLinks(`Handed off ([Open W53](${W19})).`)?.text).toBe('Handed off.')
    expect(splitWorkLinks(`W53 has the fix: [Open W53](${W19})`)?.text).toBe('W53 has the fix:')
    // Two links on one line read as a list of cards, not a sentence.
    expect(splitWorkLinks(`[Open W1](${W19}) [Open W2](conduit://session/b)`)?.text).toBe('')
  })

  it('lists each workstream once, and leaves a reply without work links alone', () => {
    expect(splitWorkLinks(`[Open W2](${W19}) and again [W2 — fix](${W19})`)?.links).toHaveLength(1)
    expect(splitWorkLinks('No links [here](https://example.com)')).toBeNull()
  })

  it('leaves a work link quoted in code as written', () => {
    const quoted = `The plugin writes \`[Open W3](${W19}) @session:zhongli/20261120_165155_a24bea\` for each.`
    expect(splitWorkLinks(quoted)).toBeNull()
    const fenced = `Like this:\n\n\`\`\`\n[Open W3](${W19})\n\`\`\`\n\nand [Open W4](${W19})`
    expect(splitWorkLinks(fenced)).toEqual({ text: `Like this:\n\n\`\`\`\n[Open W3](${W19})\n\`\`\`\n\nand W4`, links: [{ ref: 'W4', sessionId: '20261120_165155_a24bea', profile: 'zhongli' }] })
  })

  it('takes a fence only at a line’s start', () => {
    const text = `Use \`\`\`lang to open a fence.\n\n[Open W19](${W19}) @session:zhongli/20261120_165155_a24bea`
    expect(splitWorkLinks(text)?.text).toBe('Use ```lang to open a fence.')
  })

  it('closes a span only with a run as long as the one that opened it', () => {
    const quoted = `See \`\`a \` [Open W19](${W19}) b\`\` for the format.`
    expect(splitWorkLinks(quoted)?.links ?? []).toEqual([])
    const open = `A stray \` here.\n\n[Open W19](${W19})`
    expect(splitWorkLinks(open)?.links.length).toBe(1)
  })

  it('reads fences as the phone does', () => {
    const link = '[Open W3](conduit://session/c)'
    expect(splitWorkLinks(`~~~\n${link}\n~~~`)?.links ?? []).toEqual([])
    expect(splitWorkLinks(`\`\`\`\`\n\`\`\`\n${link}\n\`\`\`\n\`\`\`\``)?.links ?? []).toEqual([])
    expect(splitWorkLinks(`\`\`\`\n\`\`\` not a closer\n${link}\n\`\`\``)?.links ?? []).toEqual([])
    expect(splitWorkLinks(`> \`\`\`\n> ${link}\n> \`\`\``)?.links ?? []).toEqual([])
    expect(splitWorkLinks('Done: [W7: fix the `nil` crash](conduit://session/w7).')?.links.map(l => l.ref)).toEqual(['W7'])
  })

  it('keeps a quoted reference after a link in prose, and a CRLF blank line ends a span', () => {
    const quoted = splitWorkLinks('[Open W3](conduit://session/c) `@session:p/c` more')
    expect(quoted?.text).toBe('`@session:p/c` more')
    expect(quoted?.links.map(l => l.ref)).toEqual(['W3'])
    expect(splitWorkLinks('Done: [W7: fix the `nil` crash](conduit://session/w7) @session:p/w7.')?.text).toBe('Done: W7.')
    // A span opening in the link's title and closing after the reference quotes it: it stays as written.
    expect(splitWorkLinks('Done: [W7: `note](conduit://session/w7) @session:p/w7`')).toEqual({ text: 'Done: W7 @session:p/w7`', links: [{ ref: 'W7', sessionId: 'w7' }] })
    expect(splitWorkLinks('`note\r\n\r\n[Open W3](conduit://session/c)`')?.links.map(l => l.ref)).toEqual(['W3'])
  })

  it('reads the id and profile of a chat link', () => {
    expect(sessionInLink(W19)).toEqual({ sessionId: '20261120_165155_a24bea', profile: 'zhongli' })
    expect(sessionInLink('conduit://session/abc')).toEqual({ sessionId: 'abc', profile: undefined })
    expect(sessionInLink('https://example.com')).toBeNull()
    expect(sessionInLink('conduit://session/abc.')).toEqual({ sessionId: 'abc', profile: undefined })
  })
})

describe('references to chats', () => {
  const titles: Record<string, string> = { s1: 'Plan the trip' }
  const titleOf = (id: string) => titles[id]

  it('links a reference with the chat’s name, or Open chat', () => {
    expect(linkSessionRefs('See @session:hermes/s1. Or @session:s2', titleOf, 'Open chat')).toBe(
      'See [Plan the trip](conduit://session/s1?profile=hermes). Or [Open chat](conduit://session/s2)'
    )
  })

  it('makes a reference used as a link’s address a chat link, and leaves code and words in links alone', () => {
    expect(linkSessionRefs('[that chat](@session:hermes/s1)', titleOf, 'Open chat')).toBe('[that chat](conduit://session/s1?profile=hermes)')
    expect(linkSessionRefs('`@session:hermes/s1`', titleOf, 'Open chat')).toBe('`@session:hermes/s1`')
    expect(linkSessionRefs('``a @session:hermes/s1 b``', titleOf, 'Open chat')).toBe('``a @session:hermes/s1 b``')
    expect(linkSessionRefs('~~~\n@session:hermes/s1\n~~~', titleOf, 'Open chat')).toBe('~~~\n@session:hermes/s1\n~~~')
    // A sentence's full stop isn't part of the id.
    expect(linkSessionRefs('[that chat](@session:hermes/s1.)', titleOf, 'Open chat')).toBe('[that chat](conduit://session/s1?profile=hermes)')
    expect(linkSessionRefs('mail me@session:x', titleOf, 'Open chat')).toBe('mail me@session:x')
  })
})

describe('named refs in a Bot Chat reply', () => {
  const chatOf = (ref: string) => (ref === 'W50' ? { sessionId: 's50', profile: 'zhongli' } : undefined)

  it('links a ref the work lists, and leaves others, links and code as written', () => {
    expect(linkNamedRefs('W50 found it; W51 is new.', chatOf)).toBe('[W50](conduit://session/s50?profile=zhongli) found it; W51 is new.')
    expect(linkNamedRefs('[W50](https://x) and `W50` and W50.txt', chatOf)).toBe('[W50](https://x) and `W50` and W50.txt')
  })
})

describe("a chat window's request to open a chat in the main window (#428)", () => {
  it('lands a workstream beside the bots on the window\'s word, before the cross-bot read lists it', () => {
    expect(landsWithBots({ storedId: 's1', workstream: true }, new Set())).toBe(true)
    expect(landsWithBots({ storedId: 's1' }, new Set(['s1']))).toBe(true)
    // An ordinary chat keeps the list it was opened from.
    expect(landsWithBots({ storedId: 's1' }, new Set(['s2']))).toBe(false)
    expect(landsWithBots({ storedId: 's1', workstream: false }, new Set())).toBe(false)
  })
})

describe('a workstream link clicked in chat', () => {
  it('opens in the right Work panel from its own Bot Chat, not from another bot or chat', () => {
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: true, sessionId: 'w3', currentSessionId: 'bot-1', targetProfile: 'carl', currentProfile: 'carl' })).toBe(true)
    // Default profile (undefined vs "default") and case-insensitive names match.
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: true, sessionId: 'w3', currentSessionId: 'bot-1', targetProfile: 'default', currentProfile: undefined })).toBe(true)
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: true, sessionId: 'w3', currentSessionId: 'bot-1', targetProfile: 'Carl', currentProfile: 'carl' })).toBe(true)
    // A different bot's workstream, an ordinary chat reference, the open chat itself, or a non-Bot Chat opens in the main pane.
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: true, sessionId: 'w3', currentSessionId: 'bot-1', targetProfile: 'raiden', currentProfile: 'carl' })).toBe(false)
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: false, sessionId: 'c1', currentSessionId: 'bot-1', targetProfile: 'carl', currentProfile: 'carl' })).toBe(false)
    expect(opensInWorkPanel({ inBotChat: true, isWorkstream: true, sessionId: 'bot-1', currentSessionId: 'bot-1', targetProfile: 'carl', currentProfile: 'carl' })).toBe(false)
    expect(opensInWorkPanel({ inBotChat: false, isWorkstream: true, sessionId: 'w3', currentSessionId: 'w1', targetProfile: 'carl', currentProfile: 'carl' })).toBe(false)
  })
})
