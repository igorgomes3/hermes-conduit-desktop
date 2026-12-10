/**
 * What Hermes Desktop plugins add around the message box (`composer.*`) and
 * on the chat list's rows (`sessionRow.*`). Each lands in the same spot of
 * Conduit's own composer and chat row. No React here.
 */
import { contributionsIn, type Contribution } from './contributions'

/** The spots a plugin draws in, as Hermes Desktop names them. */
export const COMPOSER_SLOTS = ['top', 'bottom', 'underside', 'leading', 'actions'] as const
export type ComposerSlot = (typeof COMPOSER_SLOTS)[number]
export const COMPOSER_MIDDLEWARE_AREA = 'composer.middleware'
export const COMPOSER_ATTACHMENTS_AREA = 'composer.attachments'
export const composerArea = (slot: ComposerSlot): string => `composer.${slot}`

export interface PluginSlotPiece {
  /** The contribution's id, `<plugin id>:<its own id>`. */
  key: string
  pluginId: string
  render: () => unknown
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** The pieces the plugins that are on draw in one spot of the composer, in their order. */
export function composerPieces(all: readonly Contribution[], slot: ComposerSlot): PluginSlotPiece[] {
  return contributionsIn(all, composerArea(slot)).flatMap(each => {
    const render = typeof each.render === 'function' ? each.render : record(each.data).render
    return typeof render === 'function' ? [{ key: each.id, pluginId: each.pluginId, render: render as () => unknown }] : []
  })
}

/** What a plugin's middleware is handed and gives back: the words about to be sent. */
export interface PluginDraft {
  text: string
  attachments?: unknown[]
}

/** How long one handler may take before it is passed over: a plugin waiting on a host that never answers holds one send this long, no longer. */
export const MIDDLEWARE_LIMIT_MS = 5_000
const TOOK_TOO_LONG = Symbol('took too long')

/**
 * Every plugin's `composer.middleware` over a draft, in order, as Hermes Desktop runs them: a handler may rewrite the
 * draft, pass it through, or stop the send by answering null. One that throws, never answers, or answers something
 * that is no draft is passed over, so a faulty plugin never eats a message.
 */
export async function runComposerMiddleware(all: readonly Contribution[], draft: PluginDraft, limitMs = MIDDLEWARE_LIMIT_MS): Promise<PluginDraft | null> {
  let current = draft
  for (const each of contributionsIn(all, COMPOSER_MIDDLEWARE_AREA)) {
    const handler = record(each.data).handler
    if (typeof handler !== 'function') continue
    try {
      let timer: ReturnType<typeof setTimeout> | undefined
      const next: unknown = await Promise.race([
        Promise.resolve((handler as (draft: PluginDraft) => unknown)({ ...current })),
        new Promise(done => (timer = setTimeout(() => done(TOOK_TOO_LONG), limitMs)))
      ]).finally(() => clearTimeout(timer))
      if (next === TOOK_TOO_LONG) {
        console.error(`[plugin ${each.pluginId}] its composer middleware did not answer in ${limitMs} ms and was passed over`)
        continue
      }
      if (next === null) return null
      if (next && typeof next === 'object' && typeof (next as PluginDraft).text === 'string') current = { ...current, text: (next as PluginDraft).text }
    } catch (error) {
      console.error(`[plugin ${each.pluginId}] its composer middleware threw`, error)
    }
  }
  return current
}

/** What a send that waits on the plugins saw, and what the composer holds when they answer. */
export interface HeldDraft {
  text: string
  storeKey: string
  attachments: unknown
  references: unknown
  replyTo: unknown
}

/**
 * Whether a send that waited on the plugins may still go: the composer is open, it shows the same chat, and the draft's
 * words, files, references and reply are the ones the plugins read. Anything else and the draft stays as it is now.
 */
export function stillTheDraftAsked(asked: HeldDraft, now: HeldDraft & { mounted: boolean }): boolean {
  return now.mounted && now.storeKey === asked.storeKey && now.text === asked.text && sameItems(now.attachments, asked.attachments) && sameItems(now.references, asked.references) && now.replyTo === asked.replyTo
}

/** The same list, or a copy holding the same items (a draft carried to another key is a copy). */
function sameItems(a: unknown, b: unknown): boolean {
  if (a === b) return true
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i])
}

/** Whether any plugin would look at a draft before it is sent. */
export function hasComposerMiddleware(all: readonly Contribution[]): boolean {
  return contributionsIn(all, COMPOSER_MIDDLEWARE_AREA).some(each => typeof record(each.data).handler === 'function')
}

export interface PluginAttachmentSource {
  key: string
  pluginId: string
  label: string
  /** A codicon name; `plug` when the plugin names none. */
  icon: string
  run: (ctx: { insertText: (text: string) => void }) => unknown
}

/** The entries plugins add to Hermes Desktop's attach menu, which Conduit shows as buttons beside Attach. */
export function attachmentSources(all: readonly Contribution[]): PluginAttachmentSource[] {
  return contributionsIn(all, COMPOSER_ATTACHMENTS_AREA).flatMap(each => {
    const data = record(each.data)
    const label = text(data.label)
    if (!label || typeof data.run !== 'function') return []
    const icon = text(data.icon)
    return [{ key: each.id, pluginId: each.pluginId, label, icon: /^[a-z0-9-]+$/.test(icon) ? icon : 'plug', run: data.run as PluginAttachmentSource['run'] }]
  })
}

export type SessionRowSlot = 'leading' | 'trailing'

export interface PluginRowPiece {
  key: string
  pluginId: string
  render: (row: { sessionId: string }) => unknown
}

/** The decorations plugins put on a chat list row: every plugin's, each asked per row and free to answer nothing. */
export function sessionRowPieces(all: readonly Contribution[], slot: SessionRowSlot): PluginRowPiece[] {
  return contributionsIn(all, `sessionRow.${slot}`).flatMap(each => {
    // The contribution's own `render` first, then its data's, as the composer's pieces are read.
    const render = typeof each.render === 'function' ? each.render : record(each.data).render
    return typeof render === 'function' ? [{ key: each.id, pluginId: each.pluginId, render: render as PluginRowPiece['render'] }] : []
  })
}
