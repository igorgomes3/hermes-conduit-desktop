/**
 * Boards: the cards one `conduit_show` call showed in a chat, after the
 * phone's RichBoard. The plugin's answer keeps the normalized cards (so the
 * chat's history draws them again), their Markdown, the layout and the
 * follow-ups. This app draws the plainer kinds itself; a board with any
 * other kind shows its Markdown whole, never part of it. A board is drawn
 * at its call's row, or where the reply writes the board's line
 * (`placeBoards`).
 */

import { splitReply } from './media'

export const SHOW_TOOL = 'conduit_show'

export type Card = Record<string, unknown> & { type: string; title?: string }

export interface Board {
  cards: Card[]
  /** One card at a time, each card's title its tab. */
  tabs: boolean
  /** Asked as the user's next message when tapped. */
  next: string[]
  /** The cards' Markdown, shown in the board's place when they can't all be drawn. */
  markdown?: string
  /** The id its answer's `::conduit-board{id="cb-…"}` line names: a reply that writes the line draws the board there. */
  line?: string
  /** Each shown card's live name, by its place among the cards shown (null for a card without one), when any has one. */
  live?: (string | null)[]
}

/** A board a reply draws where its line is, and the `conduit_show` row it came from. */
export interface PlacedBoard {
  id: string
  board: Board
  /** The row's key: its follow-ups show while it is the last turn's last board. */
  key: string
}

/** Where a chat's boards go: the rows that draw nothing, and each reply's boards by the reply's key. */
export interface BoardPlacement {
  hidden: ReadonlySet<string>
  placed: ReadonlyMap<string, PlacedBoard[]>
}

const NOWHERE: BoardPlacement = { hidden: new Set(), placed: new Map() }

/**
 * Where a chat's boards go, after the phone's LineBoards.placement (phone issue 3215): a reply that writes a
 * board's line takes the board from the `conduit_show` row above it in its own turn, the first reply to name it,
 * and that row draws nothing. A reply without the line leaves the board at its row, and so does a later turn's.
 */
type PlacementItem = {
  kind: string
  key: string
  text?: string
  board?: Board
  steer?: boolean
  pending?: boolean
}

export function placeBoards(items: readonly PlacementItem[]): BoardPlacement {
  let hidden: Set<string> | undefined
  let placed: Map<string, PlacedBoard[]> | undefined
  const turn = new Map<string, PlacedBoard>()
  for (const item of items) {
    if (item.kind === 'user') {
      // A steer is part of the turn it steers; a queued prompt is still waiting
      // on the gateway and doesn't begin its own turn yet (phone #3287).
      if (!item.steer && !item.pending) turn.clear()
    }
    else if (item.kind === 'tool' && item.board?.line && !turn.has(item.board.line)) turn.set(item.board.line, { id: item.board.line, board: item.board, key: item.key })
    else if (item.kind === 'assistant' && turn.size && item.text?.includes('::conduit-board{')) {
      const taken = splitReply(item.text, new Set(turn.keys())).flatMap(block => (block.kind === 'board' ? [turn.get(block.id)!] : []))
      if (!taken.length) continue
      for (const board of taken) {
        turn.delete(board.id)
        ;(hidden ??= new Set()).add(board.key)
      }
      ;(placed ??= new Map()).set(item.key, taken)
    }
  }
  return hidden && placed ? { hidden, placed } : NOWHERE
}

/** Whether two replies' placed boards draw the same. */
export const sameBoards = (a: readonly PlacedBoard[] | undefined, b: readonly PlacedBoard[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.board === b[i]!.board && x.key === b[i]!.key))

/** The kinds drawn here; a composed card too, when all of it can be (`drawnCard`). */
const DRAWN = new Set(['stats', 'table', 'checklist', 'list', 'progress', 'callout', 'status', 'steps', 'timeline', 'contact'])

/** A composed card's elements drawn here; an icon names an SF Symbol, so it draws nothing. Fields wait on Conduit's chat. */
const DRAWN_ELEMENTS = new Set(['text', 'metric', 'badge', 'image', 'progress', 'divider', 'icon', 'button'])

/** What an open button opens here: a web page, or Phone, Messages or Mail. The phone's other app links don't open on a computer. */
const OPENED = /^(https:\/\/|tel:|sms:|mailto:)/i

/** A button this app answers itself: open a link, or copy its text. A tap or a send speaks for the user, so it waits on Conduit's chat. */
export const drawnButton = (button: Record<string, unknown>): boolean =>
  typeof button.label === 'string' &&
  typeof button.target === 'string' &&
  (button.action === 'copy' || (button.action === 'open' && OPENED.test(button.target)))

/**
 * Whether a card is drawn here: a kind drawn here (with the buttons this app answers, as before the rest went
 * unshown), or a composed card all of whose elements and buttons are drawn here, since its buttons are often the point.
 */
export function drawnCard(card: Card): boolean {
  if (card.type !== 'composed') return DRAWN.has(card.type)
  const actions = list(card.actions)
  if (!actions.every(drawnButton)) return false
  const items = list(card.sections).flatMap(section => list(section.items))
  if (!items.every(item => DRAWN_ELEMENTS.has(text(item.kind)) && (item.kind !== 'button' || drawnButton(item)))) return false
  // Never blank: something on the card must show, or its Markdown, which had the words, stays.
  return actions.length > 0 || items.some(shows)
}

/** An image drawn here: only one on https. */
export const drawnImage = (url: unknown): boolean => /^https:\/\//i.test(text(url))

/** Whether a composed card's element shows anything (an icon, a divider or an empty text draws nothing to read). */
function shows(item: Record<string, unknown>): boolean {
  switch (item.kind) {
    case 'text':
    case 'badge':
      return text(item.text).trim() !== ''
    case 'metric':
      return text(item.value).trim() !== ''
    case 'image':
      return drawnImage(item.url)
    case 'progress':
    case 'button':
      return true
    default:
      return false
  }
}

const object = (value: unknown): Record<string, unknown> | null => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  return null
}

/** A ::conduit-board line or a stray directive left in the Markdown. */
const cleanMarkdown = (text: string) => text.replace(/^::conduit-board\{[^}]*\}\s*$/gm, '').trim()

/**
 * The board a finished `conduit_show` call showed, or null when it showed
 * none: a Markdown-only show, or an answer whose Markdown Hermes was told to
 * put in its reply, which would show twice.
 */
export function boardFrom(name: string, result: unknown, args: unknown): Board | null {
  if (name.toLowerCase() !== SHOW_TOOL) return null
  const answer = object(result)
  if (!answer) return null
  const given = Array.isArray(answer.cards) ? answer.cards : answer.ok === true ? object(args)?.cards : undefined
  const raw = Array.isArray(given) ? given : []
  if (!raw.length) return null
  const cards = raw.filter((card): card is Card => !!card && typeof card === 'object' && typeof (card as { type?: unknown }).type === 'string')
  const markdown = typeof answer.markdown === 'string' && answer.markdown.trim() ? cleanMarkdown(answer.markdown) : undefined
  const next = (Array.isArray(answer.next) ? answer.next : [])
    .map(item => (typeof item === 'string' ? item : typeof (item as { text?: unknown })?.text === 'string' ? (item as { text: string }).text : ''))
    .filter(Boolean)
    .slice(0, 4)
  const drawable = cards.length === raw.length && cards.every(drawnCard)
  if (!drawable && !markdown) return null
  const line = typeof answer.directive === 'string' ? /^::conduit-board\{\s*id="(cb-[0-9a-f]{12})"\s*\}$/.exec(answer.directive.trim())?.[1] : undefined
  const live = cards.map(card => (typeof card.live === 'string' && card.live ? card.live : null))
  return {
    cards: drawable ? cards : [],
    tabs: answer.layout === 'tabs' && cards.length > 1,
    next,
    markdown,
    ...(line ? { line } : {}),
    ...(live.some(Boolean) ? { live } : {})
  }
}

/**
 * The chat's rows with each live card drawn only at the last row that showed
 * its name, after the phone's RichCard.current (desktop#1405): a card shown
 * again under a `live` name brings the earlier one up to date, so the earlier
 * board leaves it out. A board left with nothing draws nothing; a board shown
 * as its Markdown is never cut, so it stays unless every card in it was
 * brought up to date. The same array when no live name was shown twice.
 */
export function withCurrentLiveCards<T extends { kind: string; key: string; board?: Board }>(items: readonly T[]): readonly T[] {
  const latest = new Map<string, string>()
  let repeated = false
  for (const item of items) {
    if (item.kind !== 'tool' || !item.board?.live) continue
    for (const name of item.board.live) {
      if (!name) continue
      if (latest.has(name) && latest.get(name) !== item.key) repeated = true
      latest.set(name, item.key)
    }
  }
  if (!repeated) return items
  const stale = (name: string | null, key: string) => !!name && latest.get(name) !== key
  return items.map(item => {
    const board = item.kind === 'tool' ? item.board : undefined
    if (!board?.live || !board.live.some(name => stale(name, item.key))) return item
    if (!board.cards.length) return board.live.every(name => stale(name, item.key)) ? { ...item, board: { ...board, markdown: undefined, next: [] } } : item
    const cards = board.cards.filter((_, index) => !stale(board.live![index] ?? null, item.key))
    const live = board.live.filter(name => !stale(name, item.key))
    return {
      ...item,
      // A board left with no cards draws nothing: its Markdown was the whole board's, the stale cards' too.
      board: {
        ...board,
        cards,
        tabs: board.tabs && cards.length > 1,
        next: cards.length ? board.next : [],
        markdown: cards.length ? board.markdown : undefined,
        ...(live.some(Boolean) ? { live } : { live: undefined })
      }
    }
  })
}

// Readers for a card's parts: the plugin normalized them, so these only keep the shape safe.

export const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
export const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object') : []
export const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : [])
export const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** A progress row's share, 0 to 1. */
export function share(value: unknown, goal: unknown): number {
  const v = number(value) ?? 0
  const g = number(goal)
  if (!g || g <= 0) return Math.max(0, Math.min(1, v > 1 ? v / 100 : v))
  return Math.max(0, Math.min(1, v / g))
}

/** A contact card's person, after the phone's RichPerson. */
export interface Person {
  name: string
  detail?: string
  phone?: string
  email?: string
  url?: string
  address?: string
  note?: string
  /** A text Hermes wrote for the user to send them. */
  message?: string
  photo?: string
}

const trimmed = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

export function people(card: Card): Person[] {
  return list(card.people).flatMap(row => {
    const name = trimmed(row.name)
    if (!name) return []
    const photo = row.photo && typeof row.photo === 'object' ? trimmed((row.photo as Record<string, unknown>).url) : trimmed(row.photo)
    const web = (value: string | undefined) => (value && /^https?:\/\//i.test(value) ? value : undefined)
    return [
      {
        name,
        detail: trimmed(row.detail),
        phone: trimmed(row.phone),
        email: trimmed(row.email),
        url: web(trimmed(row.url)),
        address: trimmed(row.address),
        note: trimmed(row.note),
        message: trimmed(row.message),
        photo: web(photo)
      }
    ]
  })
}

/** The number to dial: its digits, with + when the number starts international. */
export function dialable(phone: string | undefined): string | undefined {
  if (!phone) return undefined
  const digits = phone.replace(/[^0-9]/g, '')
  if (!digits) return undefined
  const lead = phone.slice(0, phone.search(/[0-9]/))
  return lead.includes('+') ? `+${digits}` : digits
}

/** Where Send text sends: their number, or without one their email (iMessage). */
export const textRecipient = (person: Person) => dialable(person.phone) ?? person.email

/** Messages opened to a number or an email; nothing in the address can add a body. */
export const smsLink = (recipient: string) => `sms:${recipient.replace(/[^A-Za-z0-9@._+-]/g, c => encodeURIComponent(c))}`

/** The Email action's link, built so nothing in the address adds a header or a recipient. */
export const mailtoLink = (email: string) => `mailto:${email.replace(/[^A-Za-z0-9@._+-]/g, c => encodeURIComponent(c))}`
