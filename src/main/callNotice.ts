/**
 * A call from Hermes as a system notification (issue 1391): who calls, in
 * which chat and why, with Answer and Decline on it, so a call is answered
 * without first finding Conduit's window. The page's own notifications can't
 * carry buttons, so this one is the system's, made here.
 *
 * The page asks for it while its ring isn't in front and takes it down when
 * the ring settles; a button or a click comes back to the page that asked,
 * which answers or declines as its banner does. One the system puts away
 * unanswered is told too, so the page can ask again (the Mac and Windows:
 * Linux reports no close, so one dismissed there stays gone for that ring). The buttons are the Mac's
 * and Windows'; elsewhere a click still opens the window on the banner.
 */
import type { CallNotice, CallNoticeAction } from '../shared/ipc'

/** What Electron's Notification takes, as far as a call needs it. */
export interface NoticeOptions {
  title: string
  subtitle?: string
  body: string
  actions: { type: 'button'; text: string }[]
  timeoutType: 'never'
  urgency: 'critical'
}

export interface SystemNotice {
  on(event: 'click' | 'close', listener: () => void): unknown
  on(event: 'action', listener: (event: unknown, index: number) => void): unknown
  show(): void
  close(): void
}

/** The notification's words: the Mac has a line of its own for the chat, the others carry it above the reason. */
export function noticeOptions(notice: CallNotice, platform: string): NoticeOptions {
  const mac = platform === 'darwin'
  const chat = notice.chat.trim()
  const reason = notice.reason.trim()
  return {
    title: notice.title,
    ...(mac && chat ? { subtitle: chat } : {}),
    body: mac ? reason : [chat, reason].filter(Boolean).join('\n'),
    actions: [
      { type: 'button', text: notice.answer },
      { type: 'button', text: notice.decline }
    ],
    timeoutType: 'never',
    urgency: 'critical'
  }
}

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

/** A page's ask, read as text and cut to a notification's size: nothing else of it is used. */
export function callNoticeFrom(raw: unknown): CallNotice | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const notice = { id: line(r.id, 200), title: line(r.title, 200), chat: line(r.chat, 200), reason: line(r.reason, 600), answer: line(r.answer, 60), decline: line(r.decline, 60) }
  return notice.id && notice.title && notice.answer && notice.decline ? notice : null
}

export class CallNotices {
  /** Each ring's one notification, and the page it belongs to: the one whose ask made it. */
  private readonly shown = new Map<string, { made: SystemNotice; owner: number }>()

  constructor(
    private readonly make: (options: NoticeOptions) => SystemNotice | null,
    private readonly platform: string = process.platform
  ) {}

  /**
   * Shows a ring's notification, once: `tell` reaches the page that asked, its `owner`. True when this ask made
   * it. A second window ringing the same call asks too: its ask makes nothing and it is told so (`gone`), so it
   * never takes the notification for its own, and asks again once the first window's is down.
   */
  show(notice: CallNotice, tell: (action: CallNoticeAction) => void, owner = 0): boolean {
    if (!notice.id) return false
    const up = this.shown.get(notice.id)
    if (up) {
      if (up.owner !== owner) tell({ id: notice.id, what: 'gone' })
      return false
    }
    const made = this.make(noticeOptions(notice, this.platform))
    if (!made) return false
    this.shown.set(notice.id, { made, owner })
    // Being the one shown under its id is what makes it tell once: the first word takes it out.
    const once = (what: CallNoticeAction['what']) => {
      if (this.shown.get(notice.id)?.made !== made) return
      this.shown.delete(notice.id)
      tell({ id: notice.id, what })
    }
    // Only its two buttons answer: any other index is no answer at all, never a decline.
    made.on('action', (_event, index) => {
      if (index === 0) once('answer')
      else if (index === 1) once('decline')
    })
    made.on('click', () => once('open'))
    // Swept away, or put away by the system, without an answer: the page hears it is gone, so the ring, still
    // ringing in the window, can ask for another the next time the window is left.
    made.on('close', () => once('gone'))
    made.show()
    return true
  }

  /**
   * Takes a ring's notification down: answered, declined, missed or settled elsewhere. With an `owner`, only
   * that page's own: another window ringing the same call can't take down one it didn't make.
   */
  close(id: string, owner?: number): void {
    const up = this.shown.get(id)
    if (!up || (owner !== undefined && up.owner !== owner)) return
    this.shown.delete(id)
    up.made.close()
  }

  /** Takes down every notification a page made: the page reloaded or its window went away, so nothing is left to answer them. */
  closeOwned(owner: number): void {
    for (const [id, up] of [...this.shown]) if (up.owner === owner) this.close(id, owner)
  }

  closeAll(): void {
    for (const id of [...this.shown.keys()]) this.close(id)
  }
}
