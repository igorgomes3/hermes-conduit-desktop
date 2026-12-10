import { describe, expect, it, vi } from 'vitest'
import type { Contribution } from '../src/renderer/src/plugins/contributions'
import { attachmentSources, composerPieces, hasComposerMiddleware, runComposerMiddleware, sessionRowPieces, stillTheDraftAsked } from '../src/renderer/src/plugins/composerPieces'

const piece = (id: string, area: string, extra: Partial<Contribution> = {}, data: Record<string, unknown> = {}): Contribution => ({ id, pluginId: id.split(':')[0]!, source: 'plugin:x', area, data, ...extra })
const middleware = (id: string, handler: unknown, extra: Partial<Contribution> = {}) => piece(id, 'composer.middleware', extra, { handler })

describe("plugins' pieces around the message box", () => {
  it("lists a spot's pieces in their order, and only that spot's", () => {
    const all = [
      piece('a:late', 'composer.top', { order: 2, render: () => 'late' }),
      piece('b:early', 'composer.top', { order: 1 }, { render: () => 'early, from its data' }),
      piece('a:under', 'composer.underside', { render: () => 'under' }),
      piece('a:nothing', 'composer.top'),
      piece('a:off', 'composer.top', { enabled: false, render: () => 'off' })
    ]
    expect(composerPieces(all, 'top').map(each => [each.key, each.render()])).toEqual([
      ['b:early', 'early, from its data'],
      ['a:late', 'late']
    ])
    expect(composerPieces(all, 'underside').map(each => each.key)).toEqual(['a:under'])
    expect(composerPieces(all, 'actions')).toEqual([])
  })

  it('lists an attach entry with a label and something to run, with `plug` for a missing or odd icon', () => {
    const run = vi.fn()
    const all = [
      piece('a:tide', 'composer.attachments', {}, { label: ' Insert a tide ', icon: 'pulse', run }),
      piece('a:plain', 'composer.attachments', {}, { label: 'Plain', icon: 'not an icon!', run }),
      piece('a:nameless', 'composer.attachments', {}, { run }),
      piece('a:idle', 'composer.attachments', {}, { label: 'Does nothing' })
    ]
    expect(attachmentSources(all).map(each => [each.key, each.label, each.icon])).toEqual([
      ['a:tide', 'Insert a tide', 'pulse'],
      ['a:plain', 'Plain', 'plug']
    ])
  })
})

describe("plugins' composer middleware", () => {
  it('says whether any plugin reads a draft', () => {
    expect(hasComposerMiddleware([])).toBe(false)
    expect(hasComposerMiddleware([middleware('a:none', 'not a function')])).toBe(false)
    expect(hasComposerMiddleware([middleware('a:off', () => null, { enabled: false })])).toBe(false)
    expect(hasComposerMiddleware([middleware('a:one', (draft: unknown) => draft)])).toBe(true)
  })

  it('runs every handler in order, each on what the one before gave', async () => {
    const all = [
      middleware('a:second', (draft: { text: string }) => ({ ...draft, text: `${draft.text}!` }), { order: 2 }),
      middleware('b:first', async (draft: { text: string }) => ({ ...draft, text: draft.text.toUpperCase() }), { order: 1 })
    ]
    expect(await runComposerMiddleware(all, { text: 'tide' })).toEqual({ text: 'TIDE!' })
  })

  it('stops the send at the first null, and runs nothing after it', async () => {
    const later = vi.fn()
    expect(await runComposerMiddleware([middleware('a:stop', () => null, { order: 1 }), middleware('a:later', later, { order: 2 })], { text: 'tide' })).toBeNull()
    expect(later).not.toHaveBeenCalled()
  })

  it('passes over a handler that throws or answers something that is no draft, so a faulty plugin eats no message', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const all = [
      middleware('a:throws', () => {
        throw new Error('broken')
      }),
      middleware('a:rejects', () => Promise.reject(new Error('broken later'))),
      middleware('a:nothing', () => undefined),
      middleware('a:number', () => 7),
      middleware('a:keeps', (draft: { text: string }) => ({ text: `${draft.text}, kept` }))
    ]
    expect(await runComposerMiddleware(all, { text: 'tide' })).toEqual({ text: 'tide, kept' })
    expect(quiet).toHaveBeenCalledTimes(2)
    quiet.mockRestore()
  })

  it('passes over a handler that never answers, after its limit, and carries on with the rest', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const all = [middleware('a:hangs', () => new Promise(() => {}), { order: 1 }), middleware('a:keeps', (draft: { text: string }) => ({ text: `${draft.text}, kept` }), { order: 2 })]
    expect(await runComposerMiddleware(all, { text: 'tide' }, 20)).toEqual({ text: 'tide, kept' })
    expect(quiet).toHaveBeenCalledTimes(1)
    quiet.mockRestore()
  })

  it("hands each handler its own copy, so one that edits what it was given changes nothing by that alone", async () => {
    const draft = { text: 'tide' }
    await runComposerMiddleware([middleware('a:edits', (given: { text: string }) => void (given.text = 'changed'))], draft)
    expect(draft.text).toBe('tide')
  })
})

describe("plugins' marks on chat rows", () => {
  it("asks every plugin's piece per row, by the row's id", () => {
    const all = [
      piece('a:star', 'sessionRow.trailing', {}, { render: ({ sessionId }: { sessionId: string }) => (sessionId === 'mine' ? '★' : null) }),
      piece('b:dot', 'sessionRow.trailing', { render: (() => '•') as Contribution['render'] }, { render: 'not a function' }),
      piece('a:lead', 'sessionRow.leading', {}, { render: () => 'lead' }),
      piece('a:none', 'sessionRow.trailing')
    ]
    const trailing = sessionRowPieces(all, 'trailing')
    expect(trailing.map(each => each.key)).toEqual(['a:star', 'b:dot'])
    expect(trailing.map(each => each.render({ sessionId: 'mine' }))).toEqual(['★', '•'])
    expect(trailing[0]!.render({ sessionId: 'other' })).toBeNull()
    expect(sessionRowPieces(all, 'leading').map(each => each.key)).toEqual(['a:lead'])
  })
})

describe('a send that waited on the plugins', () => {
  const files = [{ id: 'f' }]
  const asked = { text: 'hello', storeKey: 'h|a', attachments: files, references: [], replyTo: null }
  const now = (change: Partial<typeof asked> & { mounted?: boolean } = {}) => ({ ...asked, mounted: true, ...change })

  it('goes when the composer still holds the draft the plugins read', () => {
    expect(stillTheDraftAsked(asked, now())).toBe(true)
    // A draft carried to another key holds copies of its lists.
    expect(stillTheDraftAsked(asked, now({ attachments: [...files], references: [] }))).toBe(true)
  })

  it('stays when the words, files, references or reply changed, the chat changed, or the composer closed', () => {
    expect(stillTheDraftAsked(asked, now({ text: 'hello there' }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ attachments: [{ id: 'g' }] }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ attachments: [] }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ references: [{ path: '/x' }] as never }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ replyTo: { id: 'r' } as never }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ storeKey: 'h|b' }))).toBe(false)
    expect(stillTheDraftAsked(asked, now({ mounted: false }))).toBe(false)
  })
})
