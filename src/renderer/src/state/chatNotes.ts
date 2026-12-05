/**
 * A chat's own notes (what a slash command printed, a /btw or /background
 * answer), which Hermes never stores, kept for the chat so a re-read or an
 * open draws them again (hermes-conduit issue 3394; the phone's
 * mergeLocalNotes). Each note remembers the stored row it followed and goes
 * back after it, or by what that row said when a compaction re-stored it
 * under new ids, or by row id order when that row isn't drawn (an older row
 * leaves the note just above the page, and reading the page holding it
 * brings the note back beside it). A note with no row goes after the stored
 * rows older than its time, or before a reply still streaming (at the end
 * when none is); a side agent's answer may also come while the chat wasn't
 * on screen. The notes keep their send order either way (desktop#934). Kept
 * per dashboard, profile and chat (transcriptCache's keyOf), across launches.
 */
import { backgroundNoteId, turnBoundaryAfter, type OutputItem, type TranscriptItem, type TranscriptState } from './transcript'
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

/** A note whose whole body is one of the shipped waiting lines. */
const isPendingText = (text: string) => PENDING_TEXTS.has(text)

/** The job a note belongs to, from its field or an old `[bg bg_x]` header. */
const jobOf = (note: Pick<ChatNote, 'text' | 'job'>): string | null => note.job ?? backgroundNoteId(note.text) ?? null

/** The old synthetic header (`[bg bg_x]`), recognized only by a real background job id. */
const LEGACY_BACKGROUND_HEADER = /^\[bg (bg_[^\]\n]+)\]\r?\n/

/** An old background answer's header and body; null when the text isn't one (a literal `[bg]` stays whole). */
function legacyBackgroundAnswer(text: string): { job: string; text: string } | null {
  const match = LEGACY_BACKGROUND_HEADER.exec(text)
  return match ? { job: match[1]!, text: text.slice(match[0].length) } : null
}

/** Whether a note is a `/bg` or `/background` receipt: only those are the old queue cards this patch removes. */
const isBackgroundCommand = (note: Pick<ChatNote, 'command'>) => {
  const command = (note.command ?? '').trim()
  return command === '/bg' || command.startsWith('/bg ') || command === '/background' || command.startsWith('/background ')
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
/** A row imported from the stored history: Hermes gave it an id, or `fromHistory` gave it an `h-` key. */
const isStoredRow = (item: TranscriptItem) => isRow(item) || /^h-\d+(-r)?$/.test(item.key)

/** How long a row's words are kept to find it by. */
const SAYS_CHARS = 400

/** A stored row as a note finds it again after a compaction re-stores it: its kind and its first words. */
function rowSays(item: TranscriptItem): string | undefined {
  if (!isRow(item)) return undefined
  const text = (item as { text?: unknown }).text
  return typeof text === 'string' && text.trim() ? `${item.kind}\t${text.trim().slice(0, SAYS_CHARS)}` : undefined
}

/**
 * Where a note added at the end of `state` goes: after the last stored row,
 * or by time alone when a live message Hermes hasn't stored follows it. A
 * background job reserves this at send, so its answer comes back to the
 * place the waiting line had even when another chat is on screen.
 */
export function noteSeat(state: TranscriptState): { after?: string | null; afterSays?: string } {
  let after: string | null = null
  let afterSays: string | undefined
  let pastStored = false
  for (const item of state.items) {
    if (item.kind === 'output') continue
    if (isRow(item)) {
      after = item.key
      afterSays = rowSays(item)
      pastStored = false
    } else if (item.kind === 'user' || item.kind === 'assistant') pastStored = true
  }
  return pastStored ? {} : { after, ...(afterSays ? { afterSays } : {}) }
}

/** How well a kept copy of an answer can be placed again: a stored row beats a time, and a null row means the top. */
function anchorScore(note: ChatNote): number {
  if (typeof note.after === 'string' && note.afterSays) return 4
  if (typeof note.after === 'string') return 3
  if (note.after === null) return 2
  return note.at !== undefined ? 1 : 0
}

/** The kept notes in the order they were sent, as far as their times say; older notes with no time keep their places. */
function inSendOrder(notes: readonly ChatNote[]): ChatNote[] {
  const out = [...notes]
  for (let i = 1; i < out.length; i++) {
    const note = out[i]!
    if (note.at === undefined) continue
    let j = i
    while (j > 0 && out[j - 1]!.at !== undefined && out[j - 1]!.at! > note.at) {
      out[j] = out[j - 1]!
      j--
    }
    out[j] = note
  }
  return out
}

/** A note in its send order among notes that already have a time. */
function insertInSendOrder(notes: readonly ChatNote[], note: ChatNote): ChatNote[] {
  if (note.at === undefined) return [...notes, note]
  const out = [...notes]
  let index = out.length
  while (index > 0) {
    const before = out[index - 1]!
    if (before.at === undefined || before.at <= note.at) break
    index--
  }
  out.splice(index, 0, note)
  return out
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
      // A note drawn from the store keeps the row it followed, even while a page that holds it is still on its way.
      const place =
        item.after !== undefined
          ? { after: item.after, ...(item.afterSays ? { afterSays: item.afterSays } : {}) }
          : pastStored
            ? {}
            : { after, ...(afterSays ? { afterSays } : {}) }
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
  let list = kept
  for (const note of fresh) list = insertInSendOrder(list, note)
  store.notes.set(chat, list)
  save(store, chat)
}

/** The fields a caller gives a note; the key and place are reserved at send for a background job. */
type ChatNoteInput = Omit<ChatNote, 'key' | 'after' | 'afterSays' | 'at'> & {
  key?: string
  after?: string | null
  afterSays?: string
  at?: number
}

/** A note for a chat that isn't on screen any more (a command that ended after the chat was left). */
export function addChatNote(chat: string, note: ChatNoteInput): void {
  if (isResetReceipt(note) || note.pending) return
  const store = load()
  const kept = store.notes.get(chat) ?? []
  // Only a header without an explicit job or command is the old bookkeeping: a new answer's literal text stays whole.
  const legacy = note.job || note.command ? null : legacyBackgroundAnswer(note.text)
  const job = note.job ?? legacy?.job ?? null
  const text = legacy?.text ?? note.text
  const key = note.key ?? newNoteKey()
  const at = note.at ?? Date.now()
  // The same background job delivered again (a reconnect) is one note, not another card.
  if (job && kept.some(before => jobOf(before) === job && before.key !== key)) return
  const existing = kept.find(before => before.key === key)
  const written: ChatNote = {
    key,
    ...(note.after !== undefined ? { after: note.after } : {}),
    ...(note.afterSays ? { afterSays: note.afterSays } : {}),
    at,
    ...(note.command ? { command: note.command } : {}),
    text,
    format: note.format,
    ...(job ? { job } : {}),
    ...(note.pending ? { pending: true as const } : {})
  }
  if (existing) {
    // A repeated settlement keeps the reserved key and place, and only refreshes the answer.
    store.notes.set(chat, kept.map(before => before.key === key ? { ...existing, ...written } : before))
  } else {
    // A completed job takes its old waiting line with it.
    const rest = job ? kept.filter(before => !(isBackgroundCommand(before) && isPendingNote(before))) : kept
    store.notes.set(chat, insertInSendOrder(rest, written))
  }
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

/** The notes kept for a chat, without the old queue receipts: those would come back at the end. */
export function chatNotes(chat: string): readonly ChatNote[] {
  const store = load()
  const kept = store.notes.get(chat)
  if (!kept) return []
  let changed = false
  const migrated: ChatNote[] = []
  for (const note of kept) {
    // Only a `/bg` or `/background` receipt is removed: another command's output may legitimately say the same words.
    if (note.pending && (isBackgroundCommand(note) || jobOf(note))) {
      changed = true
      continue
    }
    if (isBackgroundCommand(note) && isPendingText(note.text)) {
      changed = true
      continue
    }
    let next = note
    // An old markdown answer's `[bg bg_x]` first line is bookkeeping; a new answer keeps its text (job is a field).
    if (!note.command && !note.job && note.format === 'markdown') {
      const legacy = legacyBackgroundAnswer(note.text)
      if (legacy) {
        next = { ...note, job: legacy.job, text: legacy.text }
        changed = true
      }
    }
    migrated.push(next)
  }
  // One card per job: prefer the copy whose anchor can place it again, whichever order old builds saved them in.
  const best = new Map<string, number>()
  migrated.forEach((note, index) => {
    const job = jobOf(note)
    if (!job) return
    const seen = best.get(job)
    if (seen === undefined || anchorScore(note) > anchorScore(migrated[seen]!)) best.set(job, index)
  })
  const cleaned: ChatNote[] = []
  migrated.forEach((note, index) => {
    const job = jobOf(note)
    if (job && best.get(job) !== index) {
      changed = true
      return
    }
    // A steering receipt has no row that could place it: old unanchored ones were drawn at the end forever.
    if (!job && note.after === undefined && note.at === undefined && isSteerReceipt(note)) {
      changed = true
      return
    }
    cleaned.push(note)
  })
  const ordered = inSendOrder(cleaned)
  if (ordered.some((note, index) => note !== cleaned[index])) changed = true
  if (!changed && ordered.length === kept.length) return kept
  if (ordered.length) store.notes.set(chat, ordered)
  else store.notes.delete(chat)
  save(store)
  return ordered
}

/** A note's item key: unique across launches, so a kept note is never taken for another. */
export function newNoteKey(): string {
  return `note-${crypto.randomUUID()}`
}

/**
 * `state` with the kept notes it doesn't draw put back: each after the row
 * then by its stored row's id (a note whose row is older than the page
 * drawn goes above it). A note that can be placed never goes above one
 * placed before it; one with no place at all waits before a reply still
 * streaming (or at the end) without pulling a later, placed note there too.
 */
export function withChatNotes(state: TranscriptState, kept: readonly ChatNote[], includePending = false): TranscriptState {
  // A waiting line kept in the transcript of a chat left open is settled by the answer kept for it:
  // the reopen draws the answer, never the old queue receipt too. The reserved key matches even when
  // an old copy didn't carry the job.
  const waiting = state.items.some(item => item.kind === 'output' && item.pending)
  let base = state
  if (waiting) {
    const settled = new Set<string>()
    for (const note of kept) {
      settled.add(note.key)
      const job = jobOf(note)
      if (job) settled.add(job)
    }
    const items = state.items.filter(
      item => !(item.kind === 'output' && item.pending && (settled.has(item.key) || (item.job !== undefined && settled.has(item.job))))
    )
    if (items.length !== state.items.length) {
      const turnFrom = turnBoundaryAfter(state, items)
      base = { ...state, items, ...(turnFrom !== undefined ? { turnFrom } : {}) }
    }
  }
  if (!kept.length) return base
  const drawn = new Set(base.items.map(item => item.key))
  const missing = kept.filter(note => !drawn.has(note.key) && !isResetReceipt(note) && (includePending || !isPendingNote(note)))
  if (!missing.length) return base
  const at = new Map<string, number>()
  // The last row drawn saying each thing: a re-stored row's new place.
  const says = new Map<string, number>()
  base.items.forEach((item, index) => {
    at.set(item.key, index)
    const said = rowSays(item)
    if (said) says.set(said, index)
  })
  // The stored rows' times, for a note with no row of its own: after the last stored row older than it,
  // never after a live reply still streaming (its deltas must keep it at the end). A stored row Hermes
  // gave no id keeps its time too, though `fromHistory` drew it under an `h-` key.
  const times = base.items.map(item => (isStoredRow(item) && 'at' in item && typeof item.at === 'number' ? item.at : undefined))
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
  const end = base.items.length - 1
  // A note with no place stays before both the reply and its reasoning still streaming, so their
  // next deltas grow the same balloons instead of opening another one.
  const streamingAt = base.items.findIndex(item => (item.kind === 'assistant' || item.kind === 'thinking') && item.streaming)
  const tail = streamingAt === -1 ? end : Math.max(top, streamingAt - 1)
  let floor = top
  for (const note of missing) {
    const afterKey = note.after
    const found = afterKey === undefined || afterKey === null ? undefined : at.get(afterKey)
    // A compaction stores its kept rows under new ids: place the note by the old row's words, then by its id.
    const bySays = found === undefined && note.afterSays !== undefined ? says.get(note.afterSays) : undefined
    // An anchor older than every drawn row belongs above the page, not at its end: an old /bg answer
    // must not become the newest card again after every catch-up.
    const byId =
      found === undefined && bySays === undefined && afterKey !== null && afterKey !== undefined
        ? afterRowId(base, afterKey)
        : null
    // A note with no row of its own (a command typed into a running turn, a completion that came while another chat showed): its time places it.
    const byTime = afterKey === undefined && note.at !== undefined ? placeByTime(note.at) : undefined
    const placed = found ?? bySays ?? byId ?? byTime
    const anchor = afterKey === null || placed === -1 ? top : afterKey === undefined ? (byTime ?? end) : (placed ?? end)
    // A note with no place it can find waits before a streaming reply (or at the end) as a last
    // resort, but doesn't drag a later, well-anchored note there with it: only a placed note moves the floor.
    const seated = afterKey === null || placed !== undefined
    const seat = seated ? Math.max(floor, anchor) : tail
    if (seated) floor = seat
    const item: OutputItem = {
      kind: 'output',
      key: note.key,
      ...(note.command ? { command: note.command } : {}),
      ...(note.job ? { job: note.job } : {}),
      ...(note.at !== undefined ? { at: note.at } : {}),
      ...(note.after !== undefined ? { after: note.after } : {}),
      ...(note.afterSays ? { afterSays: note.afterSays } : {}),
      kept: true as const,
      text: note.text,
      format: note.format,
      ...(note.pending ? { pending: true as const } : {})
    }
    after.set(seat, [...(after.get(seat) ?? []), item])
  }
  const items: TranscriptItem[] = [...(after.get(-1) ?? [])]
  base.items.forEach((item, index) => items.push(item, ...(after.get(index) ?? [])))
  const turnFrom = turnBoundaryAfter(base, items)
  return { ...base, items, ...(turnFrom !== undefined ? { turnFrom } : {}) }
}

/**
 * Puts the notes already drawn back beside the rows they followed: `prependOlder`
 * draws the page above them, and a note whose row is on that page belongs after
 * that row, not after every row the page brought. Every note keeps its key.
 */
export function reanchorChatNotes(state: TranscriptState): TranscriptState {
  const notes: ChatNote[] = []
  const keys = new Set<string>()
  for (const item of state.items) {
    // Only a note drawn from the kept store moves: one printed live stays where the turn drew it.
    if (item.kind !== 'output' || item.kept !== true || isResetReceipt(item)) continue
    // A live or command row has no id order to place it by; leaving it where it is beats moving it to the end.
    if (typeof item.after === 'string' && rowPosition(item.after) === null) continue
    // A time-placed note keeps its seat among the notes it shares that seat with, in send order.
    if (item.after === undefined && item.at === undefined) continue
    notes.push({
      key: item.key,
      ...(item.after !== undefined ? { after: item.after } : {}),
      ...(item.afterSays ? { afterSays: item.afterSays } : {}),
      ...(item.at !== undefined ? { at: item.at } : {}),
      ...(item.command ? { command: item.command } : {}),
      ...(item.job ? { job: item.job } : {}),
      text: item.text,
      format: item.format,
      ...(item.pending ? { pending: true as const } : {})
    })
    keys.add(item.key)
  }
  if (!notes.length) return state
  const items = state.items.filter(item => !(item.kind === 'output' && keys.has(item.key)))
  const turnFrom = turnBoundaryAfter(state, items)
  const base: TranscriptState = { ...state, items, ...(turnFrom !== undefined ? { turnFrom } : {}) }
  return withChatNotes(base, inSendOrder(notes), true)
}

/**
 * The index of the last drawn row older than `anchor`; -1 when every drawn
 * row is newer, null when no row id can be compared (its place is unknown).
 */
function afterRowId(state: TranscriptState, anchor: string): number | null {
  const want = rowPosition(anchor)
  if (want === null) return null
  let found: number | null = null
  let compared = false
  state.items.forEach((item, index) => {
    if (!isRow(item)) return
    const drawn = rowPosition(item.key)
    if (drawn === null) return
    compared = true
    // A row's reasoning line comes before its reply: both share the stored id.
    if (drawn.id < want.id || (drawn.id === want.id && drawn.reasoning && !want.reasoning)) found = index
  })
  return compared ? (found ?? -1) : null
}

interface RowPosition {
  id: number
  /** A reply's reasoning line (`row-N-r`) comes before the reply itself. */
  reasoning: boolean
}

/** Hermes' stored row ids only grow, so their number says where a note belongs after a compaction; `-r` is the row's reasoning line. */
function rowPosition(key: string): RowPosition | null {
  const match = /^row-(\d+)(-r)?$/.exec(key)
  return match ? { id: Number(match[1]), reasoning: match[2] !== undefined } : null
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
