/**
 * A call from Hermes as a system notification (issue 1391): who calls, in
 * which chat and why, with Answer and Decline on it, so a call is answered
 * without first finding Conduit's window. The page's own notifications can't
 * carry buttons, so this one is the system's, made here.
 *
 * The page asks for it while its ring isn't in front and takes it down when
 * the ring settles; a button or a click comes back to the page that asked,
 * which answers or declines as its banner does. The buttons are the Mac's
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
  on(event: 'click', listener: () => void): unknown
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
  private readonly shown = new Map<string, SystemNotice>()

  constructor(
    private readonly make: (options: NoticeOptions) => SystemNotice | null,
    private readonly platform: string = process.platform
  ) {}

  /** Shows a ring's notification, once: `tell` reaches the page that asked. */
  show(notice: CallNotice, tell: (action: CallNoticeAction) => void): void {
    if (!notice.id || this.shown.has(notice.id)) return
    const made = this.make(noticeOptions(notice, this.platform))
    if (!made) return
    this.shown.set(notice.id, made)
    let told = false
    const once = (what: CallNoticeAction['what']) => {
      if (told || this.shown.get(notice.id) !== made) return
      told = true
      this.shown.delete(notice.id)
      tell({ id: notice.id, what })
    }
    made.on('action', (_event, index) => once(index === 0 ? 'answer' : 'decline'))
    made.on('click', () => once('open'))
    // Swept away without an answer, it tells nothing: the banner rings on in the window.
    made.show()
  }

  /** Takes a ring's notification down: answered, declined, missed or settled elsewhere. */
  close(id: string): void {
    const made = this.shown.get(id)
    if (!made) return
    this.shown.delete(id)
    made.close()
  }

  closeAll(): void {
    for (const id of [...this.shown.keys()]) this.close(id)
  }
}
