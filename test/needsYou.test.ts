import { describe, expect, it } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'
import {
  approvalView,
  clarifyQuestions,
  lockedAnswers,
  requestSummary,
  askedInChat,
  askedQuestionsBlock,
  unmatchedWaiting,
  waitingFromResponse,
  waitingPath,
  opensWork,
  profileWaits,
  isMissingList,
  missingPollDelay,
  WAITING_MISSING_POLL_MS,
  WAITING_POLL_MS,
  listAvailable,
  waitingProfileNames,
  applyWaitingProfileRead,
  type WaitingRow
} from '../src/renderer/src/state/needsYou'

const request = (over: Partial<PendingRequest>): PendingRequest => ({ id: 'r', method: 'approval', sessionId: 's', params: {}, receivedAt: 0, ...over })

describe('approvals', () => {
  it('labels the choices Hermes offers, in its order', () => {
    const view = approvalView({ description: 'Delete build', command: 'rm -rf build', choices: ['once', 'session', 'always', 'deny'] })
    expect(view.description).toBe('Delete build')
    expect(view.command).toBe('rm -rf build')
    expect(view.choices.map(c => [c.choice, c.label, c.tone])).toEqual([
      ['once', 'Allow once', 'primary'],
      ['session', 'Allow for this chat', 'plain'],
      ['always', 'Always allow', 'plain'],
      ['deny', 'Deny', 'danger']
    ])
  })

  it('falls back to once or deny, and a plain description', () => {
    const view = approvalView({})
    expect(view.choices.map(c => c.choice)).toEqual(['once', 'deny'])
    expect(view.description).toBe('Hermes wants to run a command.')
    expect(view.command).toBeUndefined()
  })
})

describe('questions', () => {
  it('reads a batch and what it already locked', () => {
    const params = {
      questions: [
        { qid: 'q1', question: 'Which color?', choices: ['Red', 'Blue', ''], multi_select: false },
        { qid: 'q2', question: 'Toppings?', choices: ['Cheese', 'Ham'], multi_select: true },
        { qid: 'q3', question: '' }
      ],
      answers: { q1: 'Red', q2: null }
    }
    expect(clarifyQuestions(params)).toEqual([
      { qid: 'q1', question: 'Which color?', choices: ['Red', 'Blue'], multiSelect: false },
      { qid: 'q2', question: 'Toppings?', choices: ['Cheese', 'Ham'], multiSelect: true }
    ])
    expect(lockedAnswers(params)).toEqual({ q1: 'Red', q2: null })
  })

  it('summarizes a batch by its first question', () => {
    expect(requestSummary(request({ method: 'clarify', params: { questions: [{ qid: 'a', question: 'One?' }, { qid: 'b', question: 'Two?' }] } }))).toBe('One? (+1 more)')
    expect(requestSummary(request({ params: { description: 'Run tests' } }))).toBe('Run tests')
  })
})

describe('the waiting list', () => {
  it('reads the plugin’s rows, with seconds as milliseconds', () => {
    const rows = waitingFromResponse(
      { ok: true, waiting: [{ id: 'w1', kind: 'question', session_ids: ['stored-1', 'live-1'], title: 'Trip [Recent voice conv', summary: 'Which day?', questions: 2, at: 1_763_000_000 }, { id: 'bad' }] },
      'work'
    )
    expect(rows).toEqual([
      { id: 'w1', kind: 'question', sessionIds: ['stored-1', 'live-1'], title: 'Trip', summary: 'Which day?', questions: 2, at: 1_763_000_000_000, profile: 'work' }
    ])
  })

  it('lists every workstream that waits on you, so a bot’s needs you and the list agree (Eric, 2026-12-04)', () => {
    const rows = waitingFromResponse(
      {
        waiting: [
          { id: 'a1', kind: 'approval', session_ids: ['w-1'], title: 'W1', summary: 'Push it?', at: 30, work: 'W1' },
          { id: 'work-W2', kind: 'workstream', reason: 'interrupted', work: 'W2', session_ids: ['w-2'], title: 'Tidy the docs', summary: 'Hermes restarted', questions: 0, at: 20 },
          { id: 'q1', kind: 'question', session_ids: ['w-3'], title: 'W3', summary: 'Which?', questions: 1, at: 10, work: 'W3' },
          { id: 'work-W6', kind: 'workstream', reason: 'needs_you', work: 'W6', session_ids: ['w-6'], title: 'Waits', at: 8 },
          // A reason a newer plugin names still lists the row (the bot's count includes it); one with no ref isn't one.
          { id: 'work-W4', kind: 'workstream', reason: 'later', work: 'W4', session_ids: ['w-4'], title: 'x', at: 5 },
          { id: 'work-W5', kind: 'workstream', reason: 'screen', session_ids: [], title: 'x', at: 5 }
        ]
      },
      'Conduit Chan'
    )
    expect(rows.map(r => [r.id, r.kind, r.work, r.reason])).toEqual([
      ['a1', 'approval', 'W1', undefined],
      ['work-conduit chan-W2-w-2-20', 'workstream', 'W2', 'interrupted'],
      ['q1', 'question', 'W3', undefined],
      ['work-conduit chan-W6-w-6-8', 'workstream', 'W6', 'needs_you'],
      ['work-conduit chan-W4-w-4-5', 'workstream', 'W4', undefined]
    ])
    // The Work panel answers a workstream's approval and a workstream waiting on its own; a question is answered in its chat.
    expect(rows.map(opensWork)).toEqual([true, true, false, true, true])
    // A bot's count is its profile's rows, the main profile's by no name, and never below the Work strip's own (an older plugin).
    expect(profileWaits(rows, 'conduit chan')).toBe(5)
    expect(profileWaits(rows, 'Other')).toBe(0)
    expect(profileWaits(rows, 'Other', 2)).toBe(2)
    expect(profileWaits(waitingFromResponse({ waiting: [{ id: 'm', kind: 'approval', session_ids: ['s'] }] }), 'default')).toBe(1)
    // Every bot counts its workstreams from W1: two bots' W1 rows stay two rows.
    const w1 = { id: 'work-W1', kind: 'workstream', reason: 'interrupted', work: 'W1', title: 'x', at: 1 }
    const a = waitingFromResponse({ waiting: [{ ...w1, session_ids: ['a-1'] }] }, 'Atlas')[0]!
    const b = waitingFromResponse({ waiting: [{ ...w1, session_ids: ['b-1'] }] }, 'Nova')[0]!
    expect(a.id).not.toBe(b.id)
    // One Hermes saved at two addresses names its main profile 'default' here and nothing there: one row.
    expect(waitingFromResponse({ waiting: [{ ...w1, session_ids: ['a-1'] }] }, 'default')[0]!.id).toBe(
      waitingFromResponse({ waiting: [{ ...w1, session_ids: ['a-1'] }] })[0]!.id
    )
  })

  it('keeps the hosted room a wait is in, so its row opens the room', () => {
    const rows = waitingFromResponse({ waiting: [{ id: 'w2', kind: 'approval', session_ids: ['s9'], title: 'Launch', room: ' room-7 ' }, { id: 'w3', kind: 'approval', session_ids: ['s8'], room: '' }] })
    expect(rows.map(r => r.roomId)).toEqual(['room-7', undefined])
  })

  it('lists a question that waits past its turn as a row that opens the chat that asked', () => {
    const rows = waitingFromResponse(
      {
        waiting: [],
        questions: [
          { id: 'P7', kind: 'proposal', status: 'open', text: 'Roll back the deploy?', at: 1_763_000_000, chat: 's4', session_ids: ['s4'], chat_title: 'Deploys' },
          { id: 'P8', kind: 'proposal', status: 'open', text: 'No chat to open', at: 1, session_ids: [] }
        ]
      },
      'work'
    )
    expect(rows).toEqual([
      {
        id: 'asked-work-P7-s4',
        kind: 'question',
        sessionIds: ['s4'],
        title: 'Deploys',
        summary: 'Roll back the deploy?',
        questions: 1,
        at: 1_763_000_000_000,
        profile: 'work',
        question: expect.objectContaining({ id: 'P7', text: 'Roll back the deploy?', chat: 's4' })
      }
    ])
  })

  it('draws the questions waiting past their turn in the chat that asked, oldest first', () => {
    const body = {
      questions: [
        { id: 'P9', kind: 'proposal', status: 'open', text: 'Newer', at: 3, session_ids: ['s4'], choices: ['A', 'B'], recommended: 'B', actions: ['answer'] },
        { id: 'P7', kind: 'proposal', status: 'open', text: 'Older', at: 1, session_ids: ['s4'], actions: ['approve', 'decline'] },
        { id: 'P8', kind: 'proposal', status: 'open', text: 'Elsewhere', at: 2, session_ids: ['s5'] }
      ]
    }
    const rows = [...waitingFromResponse(body, 'work'), ...waitingFromResponse(body)]
    const here = askedInChat(rows, 'work', ['s4', null])
    expect(here.map(r => r.question?.id)).toEqual(['P7', 'P9'])
    expect(here[1].question).toMatchObject({ choices: ['A', 'B'], recommended: 'B' })
    // The default profile's chat, named either way, takes only its own.
    expect(askedInChat(rows, 'default', ['s5']).map(r => r.id)).toEqual(['asked--P8-s5'])
    expect(askedInChat(rows, undefined, ['nothing'])).toEqual([])
  })

  it('keeps a question that waits past its turn listed while its chat holds a live request', () => {
    const rows = waitingFromResponse({ questions: [{ id: 'P7', status: 'open', at: 1, session_ids: ['live-1'] }] })
    expect(unmatchedWaiting(rows, [request({ sessionId: 'live-1' })]).map(r => r.id)).toEqual(['asked--P7-live-1'])
  })

  it('asks per profile', () => {
    expect(waitingPath()).toBe('/api/plugins/conduit_push/waiting')
    expect(waitingPath('my bot')).toBe('/api/plugins/conduit_push/waiting?profile=my%20bot')
  })

  it('lists a wait once when a live request already shows it', () => {
    const rows = waitingFromResponse({ waiting: [{ id: 'w1', kind: 'approval', session_ids: ['stored-1', 'live-1'], at: 1 }, { id: 'w2', kind: 'approval', session_ids: ['stored-2'], at: 1 }] })
    expect(unmatchedWaiting(rows, [request({ sessionId: 'live-1' })]).map(r => r.id)).toEqual(['w2'])
  })

  it('tells a live call the questions waiting past their turn, oldest first, with their choices', () => {
    const rows = waitingFromResponse({
      questions: [
        { id: 'P9', kind: 'proposal', status: 'open', text: 'Tag it now?', at: 3, session_ids: ['s1'], actions: ['approve', 'decline'] },
        { id: 'P7', kind: 'proposal', status: 'open', text: 'Which branch?', at: 1, session_ids: ['s2'], choices: ['main', 'release/2.4'], recommended: 'release/2.4', actions: ['answer'] },
        { id: 'P8', kind: 'proposal', status: 'open', text: 'What should it be called?', at: 2, session_ids: ['s3'], actions: ['answer'] }
      ]
    })
    const block = askedQuestionsBlock(rows)
    expect(block).toContain('- P7: «Which branch?» Choices: «main», «release/2.4». Hermes recommends «release/2.4».')
    expect(block).toContain('- P9: «Tag it now?» A yes or no.')
    expect(block).toContain('- P8: «What should it be called?»\n')
    expect(block.indexOf('P7:')).toBeLessThan(block.indexOf('P8:'))
    expect(block.indexOf('P8:')).toBeLessThan(block.indexOf('P9:'))
    expect(block).toContain('My answer to P7')
    expect(askedQuestionsBlock([])).toBe('')
  })

  it('puts a question with no time last, and calls one a yes or no only when its card offers the pair', () => {
    const body = {
      questions: [
        { id: 'P5', kind: 'proposal', status: 'open', text: 'Untimed', session_ids: ['s4'], actions: ['approve'] },
        { id: 'P6', kind: 'proposal', status: 'open', text: 'Timed', at: 2, session_ids: ['s4'], actions: ['approve', 'decline'] }
      ]
    }
    const rows = waitingFromResponse(body, 'work')
    expect(askedInChat(rows, 'work', ['s4']).map(r => r.question?.id)).toEqual(['P6', 'P5'])
    const block = askedQuestionsBlock(rows)
    expect(block.indexOf('P6:')).toBeLessThan(block.indexOf('P5:'))
    expect(block).toContain('- P5: «Untimed»\n')
    expect(block).toContain('- P6: «Timed» A yes or no.')
  })
})

describe('one profile failing must not blank the list', () => {
  it('treats only 404 / Not Found as a missing list', () => {
    expect(isMissingList('HTTP 404')).toBe(true)
    expect(isMissingList('Not Found')).toBe(true)
    expect(isMissingList('timeout')).toBe(false)
    expect(isMissingList('500')).toBe(false)
  })

  it('asks a missing list again at a pace that doubles, up to ten minutes', () => {
    expect(missingPollDelay(1)).toBe(WAITING_POLL_MS)
    expect(missingPollDelay(2)).toBe(2 * WAITING_POLL_MS)
    expect(missingPollDelay(3)).toBe(4 * WAITING_POLL_MS)
    expect(missingPollDelay(40)).toBe(WAITING_MISSING_POLL_MS)
    expect(missingPollDelay(0)).toBe(WAITING_POLL_MS)
  })

  it('counts the list available unless every profile is missing', () => {
    expect(listAvailable(['op', 'lin'], new Set(['op']))).toBe(true)
    expect(listAvailable(['op', 'lin'], new Set(['op', 'lin']))).toBe(false)
    expect(listAvailable([], new Set())).toBe(true)
  })

  it('keeps successful profiles when one 404s (mixed read)', () => {
    const byProfile = new Map<string, WaitingRow[]>()
    const missing = new Set<string>()
    const opRows = waitingFromResponse(
      { questions: [{ id: 'P46', kind: 'proposal', status: 'open', text: 'Allow?', session_ids: ['op-chat'], actions: ['approve'] }] },
      'op'
    )
    applyWaitingProfileRead('op', { ok: true, rows: opRows }, byProfile, missing)
    applyWaitingProfileRead('broken', { ok: false, message: 'HTTP 404 Not Found' }, byProfile, missing)
    applyWaitingProfileRead('lin', { ok: false, message: 'timeout' }, byProfile, missing)
    // prior lin rows would stay; none set yet
    expect([...missing]).toEqual(['broken'])
    expect(listAvailable(['op', 'broken', 'lin'], missing)).toBe(true)
    const merged = [...byProfile.values()].flat()
    expect(merged.map(r => r.question?.id)).toEqual(['P46'])
    // broken recovered later
    applyWaitingProfileRead(
      'broken',
      {
        ok: true,
        rows: waitingFromResponse(
          { questions: [{ id: 'P99', kind: 'proposal', status: 'open', text: 'Back', session_ids: ['b'], actions: ['approve'] }] },
          'broken'
        )
      },
      byProfile,
      missing
    )
    expect(missing.has('broken')).toBe(false)
    expect([...byProfile.keys()].sort()).toEqual(['broken', 'op'])
  })
})

describe('archived chat still polls its bot', () => {
  it('includes every roster bot even when no listed chat names it', () => {
    // Bot Chat archived: list.rows empty for op, but roster still has op.
    const names = waitingProfileNames([], [{ name: 'default' }, { name: 'op' }, { name: 'lin' }], [{ name: 'hidden-bot' }])
    expect(names).toEqual(['', 'hidden-bot', 'lin', 'op'])
  })

  it('accepts hidden names as plain strings too', () => {
    expect(waitingProfileNames([], [{ name: 'op' }], ['lin'])).toEqual(['lin', 'op'])
  })

  it('still lists an open ask whose session is archived (plugin payload unchanged)', () => {
    // Desktop does not filter by chat archive; plugin still returns open questions
    // for archived sessions (get_session returns them). Archive must not hide the ask.
    const rows = waitingFromResponse(
      {
        questions: [
          {
            id: 'P46',
            kind: 'proposal',
            status: 'open',
            text: 'Allow this Op Kanban chat Control on stud',
            session_ids: ['archived-op-bot-chat'],
            actions: ['approve', 'deny']
          }
        ]
      },
      'op'
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].question?.id).toBe('P46')
    expect(rows[0].sessionIds).toContain('archived-op-bot-chat')
    // askedInChat still finds it when that chat is selected
    expect(askedInChat(rows, 'op', ['archived-op-bot-chat']).map(r => r.question?.id)).toEqual(['P46'])
  })
})
