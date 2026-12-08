import { describe, expect, it, vi } from 'vitest'
import { CallNotices, callNoticeFrom, noticeOptions, type NoticeOptions, type SystemNotice } from '../src/main/callNotice'

const notice = { id: 'ring-1', title: 'Atlas wants to talk', chat: 'Trip to Lisbon', reason: 'A command needs your OK', answer: 'Answer', decline: 'Decline' }

function fake() {
  const made: { options: NoticeOptions; listeners: Record<string, (...args: unknown[]) => void>; show: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[] = []
  const make = (options: NoticeOptions): SystemNotice => {
    const one = { options, listeners: {} as Record<string, (...args: unknown[]) => void>, show: vi.fn(), close: vi.fn() }
    made.push(one)
    return { on: (event: string, listener: (...args: never[]) => void) => void (one.listeners[event] = listener as never), show: one.show, close: one.close } as SystemNotice
  }
  return { made, make }
}

/** A call's system notification (issue 1391): who, which chat, why, with Answer and Decline. */
describe("a call's system notification", () => {
  it('names the caller, the chat and the reason, with both buttons, and stays until answered', () => {
    expect(noticeOptions(notice, 'darwin')).toEqual({
      title: 'Atlas wants to talk',
      subtitle: 'Trip to Lisbon',
      body: 'A command needs your OK',
      actions: [
        { type: 'button', text: 'Answer' },
        { type: 'button', text: 'Decline' }
      ],
      timeoutType: 'never',
      urgency: 'critical'
    })
    // No line of its own for the chat off the Mac: it goes above the reason.
    const windows = noticeOptions(notice, 'win32')
    expect(windows.subtitle).toBeUndefined()
    expect(windows.body).toBe('Trip to Lisbon\nA command needs your OK')
    expect(noticeOptions({ ...notice, chat: ' ' }, 'linux').body).toBe('A command needs your OK')
  })

  it('tells the page which button was pressed, once, and a click opens the window', () => {
    const { made, make } = fake()
    const notices = new CallNotices(make, 'darwin')
    const tell = vi.fn()
    notices.show(notice, tell)
    notices.show(notice, tell)
    expect(made).toHaveLength(1)
    expect(made[0]!.show).toHaveBeenCalledOnce()
    made[0]!.listeners.action!({}, 0)
    made[0]!.listeners.action!({}, 1)
    made[0]!.listeners.click!()
    expect(tell.mock.calls).toEqual([[{ id: 'ring-1', what: 'answer' }]])

    notices.show({ ...notice, id: 'ring-2' }, tell)
    made[1]!.listeners.action!({}, 1)
    expect(tell).toHaveBeenLastCalledWith({ id: 'ring-2', what: 'decline' })
    notices.show({ ...notice, id: 'ring-3' }, tell)
    made[2]!.listeners.click!()
    expect(tell).toHaveBeenLastCalledWith({ id: 'ring-3', what: 'open' })
  })

  it('comes down when the ring settles, and says nothing after', () => {
    const { made, make } = fake()
    const notices = new CallNotices(make, 'win32')
    const tell = vi.fn()
    notices.show(notice, tell)
    notices.close('ring-1')
    notices.close('ring-1')
    expect(made[0]!.close).toHaveBeenCalledOnce()
    made[0]!.listeners.action!({}, 0)
    expect(tell).not.toHaveBeenCalled()
    // Left behind again while the same ring still rings: a new one.
    notices.show(notice, tell)
    expect(made).toHaveLength(2)
    notices.closeAll()
    expect(made[1]!.close).toHaveBeenCalledOnce()
  })

  it('shows nothing where the system has no notifications', () => {
    const notices = new CallNotices(() => null, 'linux')
    const tell = vi.fn()
    notices.show(notice, tell)
    notices.close('ring-1')
    expect(tell).not.toHaveBeenCalled()
  })

  it("reads a page's ask as text, cut to size, and refuses one with no id or words", () => {
    expect(callNoticeFrom(notice)).toEqual(notice)
    expect(callNoticeFrom({ ...notice, reason: 'x'.repeat(5000), chat: 7 })).toMatchObject({ chat: '', reason: 'x'.repeat(600) })
    expect(callNoticeFrom({ ...notice, id: '' })).toBeNull()
    expect(callNoticeFrom({ ...notice, answer: undefined })).toBeNull()
    expect(callNoticeFrom(null)).toBeNull()
  })
})
