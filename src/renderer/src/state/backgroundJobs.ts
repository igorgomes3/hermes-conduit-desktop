/**
 * Background jobs whose answer is still on its way (see `prompt.background`).
 * Their waiting lines are only drawn, never kept: the note that survives is
 * the answer, placed where the line was sent. A job's key, anchor and time
 * are reserved at send, so a completion delivered while another chat is on
 * screen (or after a re-read) comes back in the order it was sent, never at
 * the end of the queue.
 */
import type { OutputItem, TranscriptState } from './transcript'
import { backgroundNoteId } from './transcript'
import { withChatNotes, type ChatNote } from './chatNotes'

export interface BackgroundJob {
  /** Hermes' `task_id`, which its `background.complete` event carries back. */
  job: string
  /** The chat's transcriptCache key: the chat that sent the command, even if it isn't on screen now. */
  chat: string
  /** The answer's item key, reserved at send so every delivery is the same card. */
  key: string
  /** The send's time, for ordering two jobs when one finishes before the other. */
  at: number
  /** Where the waiting line stood at send (chatNotes' noteSeat). */
  after?: string | null
  afterSays?: string
  /** The command as typed and its waiting line, to draw again after a re-read while the job runs. */
  command?: string
  text: string
  format: OutputItem['format']
}

type ReservableJob = Omit<BackgroundJob, 'key'> & { key?: string }

const pending = new Map<string, BackgroundJob>()
/** Completions that arrived before `prompt.background` answered: reconciled by chat and job id, never guessed. */
const early = new Map<string, { text: string; format: OutputItem['format'] }>()
/** Jobs already settled, so a duplicate completion isn't mistaken for one still waiting on its call. */
const settled = new Set<string>()
/** The newest reserved time, so two jobs sent in the same millisecond still keep their order. */
let lastAt = 0

/** A job belongs to the chat that sent it: the same id in another chat is another card. */
const jobKey = (chat: string, job: string) => `${chat}\n${job}`

/** A send's time, strictly after the previous background send. */
export function nextBackgroundAt(): number {
  lastAt = Math.max(Date.now(), lastAt + 1)
  return lastAt
}

/** Reserves the answer's key, place and order. The same job id in one chat is one reservation. */
export function reserveBackgroundJob(input: ReservableJob): BackgroundJob {
  const key = jobKey(input.chat, input.job)
  const before = pending.get(key)
  if (before) return before
  const record: BackgroundJob = { ...input, key: input.key ?? `note-${crypto.randomUUID()}` }
  pending.set(key, record)
  return record
}

/** The reservation for a chat's job, while its answer hasn't been settled. */
export function backgroundJob(chat: string, job: string): BackgroundJob | undefined {
  return pending.get(jobKey(chat, job))
}

/** Takes a chat job's reservation: its completion settles the one card it reserved. */
export function takeBackgroundJob(chat: string, job: string): BackgroundJob | undefined {
  const key = jobKey(chat, job)
  const record = pending.get(key)
  if (record) pending.delete(key)
  if (record || early.has(key)) settled.add(key)
  return record
}

/** Whether this chat's job was already settled: a completion delivered again is not a new early one. */
export function backgroundJobSettled(chat: string, job: string): boolean {
  return settled.has(jobKey(chat, job))
}

/** Holds an answer that beat the `prompt.background` answer back; the command settles it by chat and id. */
export function stashEarlyBackgroundCompletion(chat: string, job: string, text: string, format: OutputItem['format'] = 'markdown'): void {
  early.set(jobKey(chat, job), { text, format })
}

/** The answer held for a chat's job, if it arrived before the call answered. */
export function takeEarlyBackgroundCompletion(chat: string, job: string): { text: string; format: OutputItem['format'] } | undefined {
  const key = jobKey(chat, job)
  const answer = early.get(key)
  if (answer) early.delete(key)
  return answer
}

/** Drops a chat job that never started (the call failed), so a later event can't resurrect it. */
export function forgetBackgroundJob(chat: string, job: string): void {
  const key = jobKey(chat, job)
  pending.delete(key)
  early.delete(key)
  settled.delete(key)
}

/**
 * The waiting lines still running in `chats`, put back after a re-read or a
 * reset. Every old waiting line is dropped first: it is only a line, so a
 * job whose id never came back (or a /btw from another build) can't pin one
 * at the end. A result already drawn (same key, or same job) wins over its
 * old waiting line; the line is otherwise read only and never persisted.
 */
export function withPendingBackgroundJobs(state: TranscriptState, chats: string | readonly string[]): TranscriptState {
  const keys = new Set(typeof chats === 'string' ? [chats] : chats)
  const jobs = [...pending.values()].filter(job => keys.has(job.chat))
  const base = state.items.some(item => item.kind === 'output' && item.pending)
    ? { ...state, items: state.items.filter(item => !(item.kind === 'output' && item.pending)) }
    : state
  if (!jobs.length) return base
  const drawn = new Set<string>()
  const drawnJobs = new Set<string>()
  for (const item of base.items) {
    if (item.kind !== 'output') continue
    drawn.add(item.key)
    const job = item.job ?? backgroundNoteId(item.text)
    if (job) drawnJobs.add(job)
  }
  const missing = jobs.filter(job => !drawn.has(job.key) && !drawnJobs.has(job.job))
  if (!missing.length) return base
  // Place each waiting line where its send reserved it, in send order, through the same note
  // placement a kept answer uses (a re-read between two completions mustn't land the second above the first).
  const notes: ChatNote[] = missing.map(job => ({
    key: job.key,
    ...(job.after !== undefined ? { after: job.after } : {}),
    ...(job.afterSays ? { afterSays: job.afterSays } : {}),
    at: job.at,
    ...(job.command ? { command: job.command } : {}),
    text: job.text,
    format: job.format,
    job: job.job,
    pending: true
  }))
  return withChatNotes(base, notes, false, true)
}

/** Forgets every reservation (tests). */
export function forgetBackgroundJobs(): void {
  pending.clear()
  early.clear()
  settled.clear()
  lastAt = 0
}
