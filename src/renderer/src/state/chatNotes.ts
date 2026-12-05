/**
 * A chat's own notes (what a slash command printed, a /btw or /background
 * answer), which Hermes never stores, kept for the chat so a re-read or an
 * open draws them again (hermes-conduit issue 3394; the phone's
 * mergeLocalNotes). Each note remembers the stored row it followed and goes
 * back after it, or by what that row said when a compaction re-stored it
 * under new ids, or by row id: after the last drawn row older than its
 * anchor, and above the drawn window when that row is gone, folded into a
 * compaction summary, or still on an unread older page (desktop#934,
 * desktop#1325). It goes at the end only when it came while the chat wasn't
 * on screen, and when its anchor isn't a stored row at all. The notes keep
 * their order either way. Kept per dashboard, profile and chat
 * (transcriptCache's keyOf), across launches.
 */
import { backgroundNoteId, type OutputItem, type TranscriptItem, type TranscriptState } from './transcript'
import { isResetCommand } from './slash'
import catalog from '../../../shared/strings.json'

export interface ChatNote {
  /** The note's item key, unique across launches (`note-…`). */
  key: string
  /** The stored row (`row-…`) it followed; null when it came before any, left out for a note that goes at the end. */
  after?: string | null
  /** What that row said (`rowSays`): the row under its new id once a compaction re-stored it. */
  afterSays?: string
  /** When the command printed it: a note with no drawn row goes after the rows older than it. */
  at?: number
  command?: string
  text: string
  format: OutputItem['format']
  /** The side agent's job id: a completion delivered again is that job's one note. */
  job?: string
  /** A side agent's "the answer will appear here" line, shown only while the job runs, never kept. */
  pending?: true
}

const STORAGE_KEY = 'conduit.chatNotes.v1'
/** The most notes kept, and the most text they hold together: a /background answer can run long. */
export const MAX_CHAT_NOTES = 200
export const MAX_CHAT_NOTE_CHARS = 256 * 1024

interface Kept {
  notes: Map<string, ChatNote[]>
  /** The order chats last gained a note in, oldest first, for trimming. */
  order: string[]
}

/** What was last saved, for when storage can't be read: kept for this launch only. */
let memory: [string, ChatNote[]][] = []
/** Whether the last save couldn't be written: storage then holds less than `memory`. */
let unsaved = false

const isNote = (note: unknown): note is ChatNote => {
  const n = note as Partial<ChatNote> | null
  return (
    !!n &&
    typeof n.key === 'string' &&
    typeof n.text === 'string' &&
    (n.format === 'plain' || n.format === 'markdown') &&
    (n.after === undefined || n.after === null || typeof n.after === 'string') &&
    (n.afterSays === undefined || typeof n.afterSays === 'string') &&
    (n.at === undefined || typeof n.at === 'number') &&
    (n.command === undefined || typeof n.command === 'string') &&
    (n.job === undefined || typeof n.job === 'string') &&
    (n.pending === undefined || n.pending === true)
  )
}

/** The side agents' two "the answer will appear here" lines, in every language the app ships: old ones were kept as notes. */
const PENDING_TEXTS = new Set<string>([
  'Started in the background. The answer will appear here.',
  'Answering from a snapshot of this chat. The answer will appear here.'
])
for (const key of [...PENDING_TEXTS]) {
  const translations = (catalog as Record<string, Record<string, string> | undefined>)[key]
  if (translations) for (const said of Object.values(translations)) PENDING_TEXTS.add(said)
}

/** A side agent's waiting line: drawn while it runs, never kept, so a finished job leaves no queue receipt behind. */
const isPendingNote = (note: Pick<ChatNote, 'text' | 'pending'>) => note.pending === true || PENDING_TEXTS.has(note.text)

/** The job a note belongs to, from its field or an old `[bg bg_x]` header. */
const jobOf = (note: Pick<ChatNote, 'text' | 'job'>): string | null => note.job ?? backgroundNoteId(note.text) ?? null

/** An old background answer's header (`[bg bg_x]`) is bookkeeping, not part of the answer. */
export function backgroundAnswerText(text: string): string {
  return text.replace(/^\[bg [^\]\n]+\]\r?\n/, '')
}

/**
 * Read afresh each time: every chat window is a renderer of its own sharing
 * this storage, so a copy held here would write over the notes another
 * window kept since. Two windows saving in the same instant can still lose
 * one's note (localStorage has no transaction); notes are small and rare
 * enough that this is the accepted limit.
 */
function load(): Kept {
  let parsed: unknown = memory
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!unsaved) parsed = raw ? JSON.parse(raw) : []
  } catch {
    // The copy this launch last saved.
  }
  const kept: Kept = { notes: new Map(), order: [] }
  for (const entry of Array.isArray(parsed) ? parsed : []) {
    if (!Array.isArray(entry)) continue
    const [chat, list] = entry as [unknown, unknown]
    if (typeof chat !== 'string' || !Array.isArray(list)) continue
    const valid = list.filter(isNote)
    if (!valid.length || kept.notes.has(chat)) continue
    kept.notes.set(chat, valid)
    kept.order.push(chat)
  }
  return kept
}

/** Saves `kept`, with `chat` as the newest to gain a note when one is named. */
function save(kept: Kept, chat?: string): void {
  const order = chat === undefined ? kept.order : [...kept.order.filter(key => key !== chat), chat]
  // Past either limit the oldest notes go, the chats that gained one longest ago first; the newest always stays.
  const all = order.flatMap(key => (kept.notes.get(key) ?? []).map(note => ({ key, note })))
  let chars = all.reduce((sum, entry) => sum + entry.note.text.length, 0)
  let dropped = 0
  while (all.length - dropped > 1 && (all.length - dropped > MAX_CHAT_NOTES || chars > MAX_CHAT_NOTE_CHARS)) {
    chars -= all[dropped]!.note.text.length
    dropped++
  }
  const grouped = new Map<string, ChatNote[]>()
  for (const { key, note } of all.slice(dropped)) grouped.set(key, [...(grouped.get(key) ?? []), note])
  memory = [...grouped.entries()]
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory))
    unsaved = false
  } catch {
    // Kept for this launch only.
    unsaved = true
  }
}

const isRow = (item: TranscriptItem) => item.key.startsWith('row-')

/** How long a row's words are kept to find it by. */
const SAYS_CHARS = 400

/** A stored row as a note finds it again after a compaction re-stores it: its kind and its first words. */
function rowSays(item: TranscriptItem): string | undefined {
  if (!isRow(item)) return undefined
  const text = (item as { text?: unknown }).text
  return typeof text === 'string' && text.trim() ? `${item.kind}\t${text.trim().slice(0, SAYS_CHARS)}` : undefined
}

// Output labeled with a reset command is the Bot Chat's immediate explanation:
// other chats navigate away, and the compaction result itself is labeled /compress.
// Don't replay the explanation as transcript history, including older saved copies.
function isResetReceipt(item: { command?: string }): boolean {
  return item.command !== undefined && isResetCommand(item.command)
}

/** A `/steer` receipt: old ones with no row or time were drawn at the end forever. */
const isSteerReceipt = (note: ChatNote) => {
  const command = (note.command ?? '').trim()
  return command === '/steer' || command.startsWith('/steer ')
}

/** Leave immediate command receipts out of the in-memory transcript used on reopen. */
export function withoutResetReceipts(state: TranscriptState): TranscriptState {
  const items = state.items.filter(item => item.kind !== 'output' || !isResetReceipt(item))
  return items.length === state.items.length ? state : { ...state, items }
}

/**
 * The output items `state` draws, each with the stored row it follows. One
 * drawn after a message Hermes hadn't stored yet (a live turn's, under its
 * live key) goes at the end, never above that message once it's stored.
 */
function notesIn(state: TranscriptState): ChatNote[] {
  const found: ChatNote[] = []
  let after: string | null = null
  let afterSays: string | undefined
  let pastStored = false
  for (const item of state.items) {
    if (item.kind === 'output') {
      if (isResetReceipt(item) || item.pending) continue
      const place = pastStored ? {} : { after, ...(afterSays ? { afterSays } : {}) }
      found.push({
        key: item.key,
        ...place,
        ...(item.at !== undefined ? { at: item.at } : {}),
        ...(item.command ? { command: item.command } : {}),
        ...(item.job ? { job: item.job } : {}),
        text: item.text,
        format: item.format
      })
    } else if (isRow(item)) {
      after = item.key
      afterSays = rowSays(item)
      pastStored = false
    } else if (item.kind === 'user' || item.kind === 'assistant') {
      pastStored = true
    }
  }
  return found
}

/** Keeps the notes the chat draws now, with those it kept before that it doesn't draw. */
export function rememberChatNotes(chat: string, state: TranscriptState): void {
  const drawn = notesIn(state)
  if (!drawn.length) return
  const store = load()
  const kept = store.notes.get(chat) ?? []
  const known = new Set(kept.map(note => note.key))
  const fresh = drawn.filter(note => {
    if (known.has(note.key)) return false
    const job = jobOf(note)
    return !job || !kept.some(before => jobOf(before) === job)
  })
  if (!fresh.length) return
  store.notes.set(chat, [...kept, ...fresh])
  save(store, chat)
}

/** A note for a chat that isn't on screen any more (a command that ended after the chat was left). */
export function addChatNote(chat: string, note: Omit<ChatNote, 'key' | 'after' | 'at'>): void {
  if (isResetReceipt(note) || note.pending) return
  const store = load()
  const kept = store.notes.get(chat) ?? []
  // The same background job delivered again (a reconnect) is one note, not another card.
  const job = jobOf(note)
  if (job && kept.some(before => jobOf(before) === job)) return
  // A completed job takes its old waiting line with it.
  const rest = job ? kept.filter(before => !isPendingNote(before)) : kept
  store.notes.set(chat, [...rest, { key: newNoteKey(), ...note, at: Date.now() }])
  save(store, chat)
}

/**
 * Forgets one kept note, whichever chat keeps it (note keys are unique across
 * launches), so no re-read or open draws it again: the reader removed it
 * (hermes-conduit issue 3696; the phone's removeLocalNote).
 */
export function forgetChatNote(key: string): void {
  const store = load()
  let found = false
  for (const [chat, list] of store.notes) {
    const rest = list.filter(note => note.key !== key)
    if (rest.length === list.length) continue
    found = true
    if (rest.length) store.notes.set(chat, rest)
    else store.notes.delete(chat)
  }
  if (found) save(store)
}

/** The notes kept for a chat, without the old receipts a live turn left unanchored: those would come back at the end. */
export function chatNotes(chat: string): readonly ChatNote[] {
  const store = load()
  const kept = store.notes.get(chat)
  if (!kept) return []
  let changed = false
  // Older builds kept the side agent's waiting line and the answer's `[bg bg_x]` header: drop the first,
  // keep the job from the second, and draw only the answer.
  const migrated: ChatNote[] = []
  for (const note of kept) {
    if (isPendingNote(note)) {
      changed = true
      continue
    }
    const text = backgroundAnswerText(note.text)
    const job = jobOf(note)
    if ((job && !note.job) || text !== note.text) {
      changed = true
      migrated.push({ ...note, ...(job && !note.job ? { job } : {}), text })
    } else migrated.push(note)
  }
  const anchoredJobs = new Set(
    migrated
      .filter(note => note.after !== undefined || note.at !== undefined)
      .map(note => jobOf(note))
      .filter((job): job is string => !!job)
  )
  const seenJobs = new Set<string>()
  const cleaned = migrated.filter(note => {
    if (note.after !== undefined || note.at !== undefined) return true
    // A steering receipt has no row that could place it, and a background answer delivered twice reads twice.
    if (isSteerReceipt(note)) {
      changed = true
      return false
    }
    const job = jobOf(note)
    if (!job) return true
    if (anchoredJobs.has(job) || seenJobs.has(job)) {
      changed = true
      return false
    }
    seenJobs.add(job)
    return true
  })
  if (!changed && cleaned.length === kept.length) return kept
  if (cleaned.length) store.notes.set(chat, cleaned)
  else store.notes.delete(chat)
  save(store)
  return cleaned
}

/** A note's item key: unique across launches, so a kept note is never taken for another. */
export function newNoteKey(): string {
  return `note-${crypto.randomUUID()}`
}

/**
 * `state` with the kept notes it doesn't draw put back: each after the row
 * it followed, or by what that row said when a compaction re-stored it,
 * then by its stored row's id, never above a note that came before it. A row
 * that is gone, folded into a compaction summary, or still on an unread
 * older page is found by the id order all the same: the note goes after the
 * last drawn row older than it, above the drawn window when there is none,
 * never at the end among newer turns (desktop#1325).
 */
export function withChatNotes(state: TranscriptState, kept: readonly ChatNote[]): TranscriptState {
  // A waiting line kept in the transcript of a chat left open is settled by the answer kept for it:
  // the reopen draws the answer, never the old queue receipt too.
  const waiting = state.items.some(item => item.kind === 'output' && item.pending)
  let base = state
  if (waiting) {
    const jobs = new Set(kept.map(jobOf).filter((job): job is string => !!job))
    const items = state.items.filter(item => !(item.kind === 'output' && item.pending && (!item.job || jobs.has(item.job))))
    if (items.length !== state.items.length) base = { ...state, items }
  }
  if (!kept.length) return base
  const drawn = new Set(base.items.map(item => item.key))
  const missing = kept.filter(note => !drawn.has(note.key) && !isResetReceipt(note) && !isPendingNote(note))
  if (!missing.length) return base
  const at = new Map<string, number>()
  // The last row drawn saying each thing: a re-stored row's new place.
  const says = new Map<string, number>()
  base.items.forEach((item, index) => {
    at.set(item.key, index)
    const said = rowSays(item)
    if (said) says.set(said, index)
  })
  // The rows' times, for a note whose anchor is a live one or a hidden command row: after the last row older than it.
  const times = base.items.map(item => (item.kind === 'output' ? undefined : 'at' in item && typeof item.at === 'number' ? item.at : undefined))
  const placeByTime = (time: number): number | undefined => {
    let placed: number | undefined
    times.forEach((rowAt, index) => {
      if (rowAt !== undefined && rowAt <= time) placed = index
    })
    return placed
  }
  // The notes by the item they go after: -1 is the top, items.length - 1 the end.
  const after = new Map<number, OutputItem[]>()
  // A long-chat notice stays above the notes, as prependOlder expects it to lead.
  const top = base.items[0]?.key === 'long-chat' ? 0 : -1
  let floor = top
  for (const note of missing) {
    const end = base.items.length - 1
    const afterKey = note.after
    const found = afterKey === undefined || afterKey === null ? undefined : at.get(afterKey)
    // A compaction stores its kept rows under new ids: place the note by the old row's words, then by its id.
    const bySays = found === undefined && note.afterSays !== undefined ? says.get(note.afterSays) : undefined
    const byId =
      found === undefined && bySays === undefined && afterKey !== null && afterKey !== undefined
        ? afterRowId(base, afterKey)
        : null
    // A note with no row of its own (a command typed into a running turn, a completion that came while another chat showed): its time places it.
    const byTime = afterKey === undefined && note.at !== undefined ? placeByTime(note.at) : undefined
    const placed = found ?? bySays ?? byId ?? byTime
    const anchor = afterKey === null || placed === -1 ? top : afterKey === undefined ? (byTime ?? end) : (placed ?? end)
    floor = Math.max(floor, anchor)
    const item: OutputItem = {
      kind: 'output',
      key: note.key,
      ...(note.command ? { command: note.command } : {}),
      ...(note.job ? { job: note.job } : {}),
      text: backgroundAnswerText(note.text),
      format: note.format
    }
    after.set(floor, [...(after.get(floor) ?? []), item])
  }
  const items: TranscriptItem[] = [...(after.get(-1) ?? [])]
  base.items.forEach((item, index) => items.push(item, ...(after.get(index) ?? [])))
  // The turn boundary is an index: a note put above it moves it down by that note, as prependOlder does.
  let above = 0
  if (base.turnFrom !== undefined) {
    for (const [floor, list] of after) if (floor < base.turnFrom) above += list.length
  }
  return base.turnFrom === undefined ? { ...base, items } : { ...base, items, turnFrom: base.turnFrom + above }
}

/** The index of the last drawn `row-` older than `anchor`; -1 when every drawn row is newer. */
function afterRowId(state: TranscriptState, anchor: string): number | null {
  const id = rowNumber(anchor)
  if (id === null) return null
  let found = -1
  state.items.forEach((item, index) => {
    if (!isRow(item)) return
    const drawn = rowNumber(item.key)
    if (drawn !== null && drawn < id) found = index
  })
  return found
}

/** Hermes' stored row ids only grow, so their number says where a note belongs after a compaction. */
function rowNumber(key: string): number | null {
  const match = /^row-(\d+)$/.exec(key)
  return match ? Number(match[1]) : null
}

/**
 * `state` without one of its notes: a note taken out above a running turn's
 * boundary moves that index up with it, as withdrawPendingUser does.
 */
export function withoutChatNote(state: TranscriptState, key: string): TranscriptState {
  const index = state.items.findIndex(item => item.kind === 'output' && item.key === key)
  if (index < 0) return state
  const turnFrom = state.turnFrom === undefined || state.turnFrom <= index ? state.turnFrom : state.turnFrom - 1
  return { ...state, items: state.items.filter((_, at) => at !== index), turnFrom }
}

/** Forgets every kept note (tests). */
export function forgetChatNotes(): void {
  memory = []
  unsaved = false
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing kept.
  }
}
