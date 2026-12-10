// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { blockGroups, blockedWait, blockersFinished, foldLanes, parseBoard, recentDone, type KanbanTask, type KanbanTaskDetail } from '../src/renderer/src/state/kanban'

const DAY = 86_400_000
const now = Date.UTC(2026, 11, 2)
const task = (id: string, status: string, extra: Partial<KanbanTask> = {}): KanbanTask => ({ id, title: `Task ${id}`, status, priority: 0, commentCount: 0, ...extra })

describe('a calmer board', () => {
  it('reads why a Blocked task waits from Hermes’ block_kind', () => {
    const board = parseBoard({ columns: [{ name: 'blocked', tasks: [{ id: 'b', status: 'blocked', block_kind: 'capability' }, { id: 'c', status: 'blocked', block_kind: '' }] }] })
    expect(board.columns[0]!.tasks.map(t => t.blockKind)).toEqual(['capability', undefined])
  })

  it('groups Blocked by reason, what waits on you first, and leaves an older Hermes ungrouped', () => {
    const blocked = [
      task('a', 'blocked'),
      task('b', 'blocked', { blockKind: 'capability' }),
      task('c', 'blocked', { blockKind: 'needs_input' }),
      task('d', 'blocked', { blockKind: 'transient' }),
      task('e', 'blocked', { blockKind: 'needs_input' }),
      task('f', 'blocked', { blockKind: 'something_new' })
    ]
    expect(blockGroups(blocked)?.map(row => [row.group, row.tasks.map(t => t.id)])).toEqual([
      ['needs_input', ['c', 'e']],
      ['capability', ['b']],
      ['transient', ['d']],
      ['other', ['a', 'f']]
    ])
    expect(blockGroups([task('a', 'blocked'), task('b', 'blocked')])).toBeNull()
  })

  it('shows Done’s last week by itself', () => {
    const done = [task('new', 'done', { completedAt: now - DAY }), task('edge', 'done', { completedAt: now - 7 * DAY }), task('old', 'done', { completedAt: now - 8 * DAY }), task('when', 'done')]
    expect(recentDone(done, now).map(t => t.id)).toEqual(['new', 'edge'])
  })

  it('folds the empty lanes, and keeps one that was opened', () => {
    const columns = [
      { name: 'triage', tasks: [] },
      { name: 'todo', tasks: [task('a', 'todo')] },
      { name: 'ready', tasks: [] },
      { name: 'done', tasks: [] }
    ]
    const { shown, folded } = foldLanes(columns, new Set(['ready']))
    expect(shown.map(c => c.name)).toEqual(['todo', 'ready'])
    expect(folded.map(c => c.name)).toEqual(['triage', 'done'])
  })

  it('finds the worker’s question as the phone does', () => {
    const detail = (events: KanbanTaskDetail['events'], runs: KanbanTaskDetail['runs'] = []): KanbanTaskDetail => ({ task: task('a', 'blocked'), comments: [], events, runs, attachments: [], parents: [], children: [] })
    expect(blockedWait(detail([{ id: '2', kind: 'blocked', createdAt: 2000, payload: { reason: 'Which mailbox?' } }, { id: '1', kind: 'claimed', createdAt: 1000 }]))).toEqual({ question: 'Which mailbox?' })
    expect(blockedWait(detail([{ id: '1', kind: 'blocked', createdAt: 1000, payload: { reason: 'initial_status' } }]))).toBe('createdBlocked')
    expect(blockedWait(detail([{ id: '1', kind: 'blocked', createdAt: 1000 }]))).toBe('noReason')
    // A newer transition makes the question stale.
    expect(blockedWait(detail([{ id: '2', kind: 'unblocked', createdAt: 2000 }, { id: '1', kind: 'blocked', createdAt: 1000, payload: { reason: 'Old' } }]))).toBeNull()
    // No blocked event: the newest run that ended blocked.
    expect(blockedWait(detail([], [{ id: 'r', status: 'done', outcome: 'blocked', summary: 'Need a token', endedAt: 1000 }]))).toEqual({ question: 'Need a token' })
    expect(blockedWait(detail([]))).toBeNull()
  })

  it('says a block outlasted its blockers only when every blocker is known done', () => {
    const detail = (...statuses: string[]): KanbanTaskDetail => ({ task: task('a', 'blocked'), comments: [], events: [], runs: [], attachments: [], parents: statuses.map((status, i) => ({ id: `p${i}`, title: `P${i}`, status })), children: [] })
    expect(blockersFinished(detail('done'))).toBe(true)
    expect(blockersFinished(detail('done', 'archived'))).toBe(true)
    expect(blockersFinished(detail())).toBe(false)
    expect(blockersFinished(detail('done', 'running'))).toBe(false)
    // A blocker whose status didn't come isn't known to be done.
    expect(blockersFinished(detail('done', ''))).toBe(false)
  })
})

const board = {
  columns: [
    { name: 'triage', tasks: [] as KanbanTask[] },
    { name: 'todo', tasks: [task('a', 'todo', { assignee: 'work' }), task('b', 'todo')] },
    { name: 'blocked', tasks: [task('q', 'blocked', { blockKind: 'needs_input' }), task('k', 'blocked', { blockKind: 'capability' })] },
    { name: 'done', tasks: [task('d1', 'done', { completedAt: Date.now() - DAY }), task('d2', 'done', { completedAt: Date.now() - 30 * DAY }), task('d3', 'done', { completedAt: Date.now() - 40 * DAY })] }
  ],
  assignees: ['work']
}
vi.mock('../src/renderer/src/state/useKanban', () => ({
  useKanban: () => ({
    lists: [],
    host: null,
    slug: null,
    pickBoard: () => {},
    board,
    error: null,
    unavailable: false,
    defaultAssignee: 'default',
    patch: async () => undefined,
    create: async () => null,
    remove: async () => {},
    comment: async () => {},
    detail: async () => null,
    touched: { revision: 0, ids: new Set<string>() }
  })
}))

async function drawBoard(bots: unknown[] = []) {
  const path = '../src/renderer/src/components/KanbanBoard.tsx'
  const { KanbanBoard } = (await import(/* @vite-ignore */ path)) as { KanbanBoard: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(KanbanBoard as never, { connected: true, bots, tiles: [], segment: null } as never)))
  await settle()
  return { host, root }
}

describe('the calmer board, drawn', () => {
  it('folds empty lanes into the strip, groups Blocked and shows Done’s last week until Show all', async () => {
    const { host, root } = await drawBoard()
    const laneNames = () => [...host.querySelectorAll('section.lane')].map(lane => lane.getAttribute('aria-label'))
    expect(laneNames()).toEqual(['To Do', 'Blocked', 'Done'])
    expect([...host.querySelectorAll('section.lane-folded')].map(lane => lane.getAttribute('aria-label'))).toEqual(['Triage'])
    expect(host.querySelector('.board-lanes-button')?.textContent).toContain('3 of 4')
    const blocked = host.querySelector('section.lane[aria-label="Blocked"]')!
    expect([...blocked.querySelectorAll('.lane-group')].map(g => g.textContent)).toEqual(['Needs your answer1', 'No access1'])
    const done = () => [...host.querySelectorAll('section.lane[aria-label="Done"] button.card')].map(b => b.textContent)
    expect(done()).toEqual(['Task d1'])
    act(() => (host.querySelector('section.lane[aria-label="Done"] .lane-more') as HTMLElement).click())
    expect(done()).toEqual(['Task d1', 'Task d2', 'Task d3'])
    // The strip opens a folded lane on the board.
    act(() => (host.querySelector('section.lane-folded button') as HTMLElement).click())
    await settle()
    expect(laneNames()).toEqual(['Triage', 'To Do', 'Blocked', 'Done'])
    // Only the open empty lane has a fold button, and it puts the lane back in the strip.
    expect([...host.querySelectorAll('section.lane .lane-fold')].map(b => b.getAttribute('aria-label'))).toEqual(['Fold into Empty, Triage'])
    act(() => (host.querySelector('section.lane[aria-label="Triage"] .lane-fold') as HTMLElement).click())
    await settle()
    expect(laneNames()).toEqual(['To Do', 'Blocked', 'Done'])
    expect([...host.querySelectorAll('section.lane-folded')].map(lane => lane.getAttribute('aria-label'))).toEqual(['Triage'])
    act(() => root.unmount())
    host.remove()
  })

  it('folds an opened lane again when the board is drawn afresh', async () => {
    const first = await drawBoard()
    act(() => (first.host.querySelector('section.lane-folded button') as HTMLElement).click())
    await settle()
    expect(first.host.querySelector('section.lane[aria-label="Triage"]')).not.toBeNull()
    act(() => first.root.unmount())
    first.host.remove()
    const again = await drawBoard()
    expect(again.host.querySelector('section.lane[aria-label="Triage"]')).toBeNull()
    expect([...again.host.querySelectorAll('section.lane-folded')].map(lane => lane.getAttribute('aria-label'))).toEqual(['Triage'])
    act(() => again.root.unmount())
    again.host.remove()
  })

  it('folds the lanes an Assigned to pick empties', async () => {
    const { host, root } = await drawBoard()
    const laneNames = () => [...host.querySelectorAll('section.lane')].map(lane => lane.getAttribute('aria-label'))
    const who = host.querySelector('.board-who') as HTMLElement
    act(() => who.click())
    await settle()
    const option = [...document.querySelectorAll('[role="option"]')].find(row => row.textContent === 'work') as HTMLElement | undefined
    expect(option).toBeDefined()
    act(() => option!.click())
    await settle()
    // Only To Do holds work's task: the other lanes fold into the strip.
    expect(laneNames()).toEqual(['To Do'])
    expect([...host.querySelectorAll('section.lane-folded')].map(lane => lane.getAttribute('aria-label'))).toEqual(['Triage', 'Blocked', 'Done'])
    act(() => root.unmount())
    host.remove()
  })

  it('says nothing matches, not that the board is empty, when Assigned to picks someone with no tasks', async () => {
    const { host, root } = await drawBoard([{ name: 'idle', title: 'Idle' }])
    act(() => (host.querySelector('.board-who') as HTMLElement).click())
    await settle()
    const option = [...document.querySelectorAll('[role="option"]')].find(row => row.textContent === 'Idle') as HTMLElement | undefined
    expect(option).toBeDefined()
    act(() => option!.click())
    await settle()
    expect(host.querySelectorAll('section.lane').length).toBe(0)
    expect(host.querySelector('.board-empty')?.textContent).toBe('No tasks match.')
    act(() => root.unmount())
    host.remove()
  })
})
