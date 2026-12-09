// @vitest-environment happy-dom
/**
 * A confirmation whose page goes on a shown-dashboard switch (issue 1458, audit Desktop-035 D35-A).
 *
 * `DialogHost` mounts outside the keyed `Shell` (main.tsx:90 vs App.tsx's `key={status.url}`), so a
 * question it drew outlives the page that asked it. The answers these pages give are destructive and
 * routed unpinned (main routes an unpinned call to the dashboard now shown, index.ts:1813/1819), so a
 * late answer would delete on the wrong Hermes, where the id is a 404, and the failure would land on
 * the unmounted page: the dialog closed as if accepted and the user was told nothing.
 *
 * The fix is the family's own rule (`state/dialogs.ts`'s `signal`, #1241/#1295/#1322/#1359): the page
 * passes its `AbortController`, so the dialog dies with the page and no late answer exists.
 *
 * The stand-in for main routes an unpinned call to whichever dashboard is shown, exactly as
 * `test/hostActionsSwitch.test.ts` models main/index.ts.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { settle } from './hookHarness'

const A = 'https://a.example'
const B = 'https://b.example'

type Call = { method: string; path: string; host: string; pinned?: string }
type Job = Record<string, unknown>
type Task = Record<string, unknown>

let shown = A
let calls: Call[] = []
let jobsByHost: Record<string, Job[]> = {}
let tasksByHost: Record<string, Task[]> = {}

const job = (id: string, name: string) => ({ id, name, enabled: true, profile: 'default', schedule: { kind: 'cron', expr: '0 8 * * *' } })

function answer(host: string, method: string, path: string): { ok: true; result: unknown } | { ok: false; error: string; code?: number } {
  if (method === 'GET' && path.startsWith('/api/cron/jobs')) return { ok: true, result: { jobs: jobsByHost[host] } }
  if (method === 'DELETE' && path.startsWith('/api/cron/jobs/')) {
    const id = decodeURIComponent(path.split('?')[0].split('/')[4])
    const list = jobsByHost[host]
    const at = list.findIndex(row => row.id === id)
    if (at < 0) return { ok: false, error: 'Not Found', code: 404 }
    list.splice(at, 1)
    return { ok: true, result: { ok: true } }
  }
  if (method === 'GET' && path.startsWith('/api/plugins/kanban/boards')) return { ok: true, result: { current: 'seabag', boards: [{ slug: 'seabag', name: 'SeaBag', total: tasksByHost[host].length, is_current: true }] } }
  if (method === 'GET' && path.startsWith('/api/plugins/kanban/board')) return { ok: true, result: { columns: [{ name: 'todo', tasks: tasksByHost[host] }, { name: 'done', tasks: [] }], assignees: [] } }
  if (method === 'GET' && path.startsWith('/api/plugins/kanban/tasks/')) {
    const id = decodeURIComponent(path.split('?')[0].split('/')[5])
    const task = tasksByHost[host].find(row => row.id === id)
    return task ? { ok: true, result: { task } } : { ok: false, error: 'Not Found', code: 404 }
  }
  if (method === 'DELETE' && path.startsWith('/api/plugins/kanban/tasks/')) {
    const id = decodeURIComponent(path.split('?')[0].split('/')[5])
    const list = tasksByHost[host]
    const at = list.findIndex(row => row.id === id)
    if (at < 0) return { ok: false, error: 'Not Found', code: 404 }
    list.splice(at, 1)
    return { ok: true, result: { ok: true } }
  }
  return { ok: true, result: {} }
}

beforeEach(() => {
  setLanguage('en')
  localStorage.clear()
  shown = A
  calls = []
  jobsByHost = { [A]: [job('job-a1', 'A brief')], [B]: [job('job-b1', 'B brief')] }
  tasksByHost = { [A]: [{ id: 'task-a1', title: 'Ship it', status: 'todo' }], [B]: [{ id: 'task-b1', title: 'B task', status: 'todo' }] }
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string, _body?: unknown, _timeout?: unknown, pinnedHost?: string) => {
      if (pinnedHost !== undefined && pinnedHost !== shown) return { ok: false, error: 'That Hermes is no longer shown.' }
      const host = shown
      calls.push({ method, path, host, pinned: pinnedHost })
      return answer(host, method, path)
    },
    rpcOutcome: async () => ({ ok: true, result: {} }),
    keptHttp: async () => ({ ok: false, error: 'unused in this test' }),
    keptRpc: async () => ({ ok: false, error: 'unused in this test' }),
    httpCancel: () => {},
    reconnect: async () => {},
    onEvent: () => () => {}
  }
})

afterEach(() => {
  document.body.replaceChildren()
})

const text = (node: ParentNode) => node.textContent ?? ''
const deletes = () => calls.filter(call => call.method === 'DELETE')

async function importFresh() {
  vi.resetModules()
  // Paths in variables: a literal .tsx import fails typecheck in this node project (TS6142).
  const dialogsPath = '../src/renderer/src/components/Dialogs.tsx'
  const scheduledPath = '../src/renderer/src/components/ScheduledJobs.tsx'
  const boardPath = '../src/renderer/src/components/KanbanBoard.tsx'
  const dg = (await import(/* @vite-ignore */ dialogsPath)) as { DialogHost: unknown }
  const sj = (await import(/* @vite-ignore */ scheduledPath)) as { ScheduledJobs: unknown }
  const kb = (await import(/* @vite-ignore */ boardPath)) as { KanbanBoard: unknown }
  return { DialogHost: dg.DialogHost, ScheduledJobs: sj.ScheduledJobs, KanbanBoard: kb.KanbanBoard }
}

/** DialogHost outside the Shell, as main.tsx mounts it: it survives the page's unmount. */
function mountDialogs(DialogHost: unknown) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(createElement(DialogHost as never)))
  return { container, unmount: () => act(() => root.unmount()) }
}

/** One page per dashboard, as Shell key={status.url} draws it: a switch is a fresh root. */
function mountPage(component: unknown, props: Record<string, unknown>) {
  let root: ReturnType<typeof createRoot> | null = null
  let container = document.createElement('div')
  const draw = async (next: string) => {
    if (root) await act(async () => root!.unmount())
    shown = next
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root!.render(createElement(component as never, props as never)))
    for (let i = 0; i < 6; i++) await settle()
  }
  return {
    draw,
    containerOf: () => container,
    unmount: () => {
      if (root) act(() => root!.unmount())
    }
  }
}

function bySelector(host: ParentNode, selector: string, needle?: string): HTMLElement {
  const found = [...host.querySelectorAll(selector)].find(el => !needle || (el.textContent ?? '').includes(needle))
  if (!found) throw new Error(`no ${selector}${needle ? ` "${needle}"` : ''}`)
  return found as HTMLElement
}

const confirmButton = () => bySelector(document.body.querySelector('.conduit-dialog') ?? document.body, 'button', 'Delete')

/** The row's More button, then Delete, as the list asks a job's removal. */
async function openJobDelete(page: { containerOf: () => HTMLElement }) {
  const more = bySelector(page.containerOf(), 'button[aria-label="More"]')
  await act(async () => {
    more.click()
    await settle()
  })
  const del = bySelector(page.containerOf(), '[role="menuitem"]', 'Delete')
  await act(async () => {
    del.click()
    await settle()
  })
}

async function openTaskDeleteFromCard(page: { containerOf: () => HTMLElement }) {
  const card = bySelector(page.containerOf(), 'button.card', 'Ship it')
  await act(async () => {
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle()
  })
  const del = bySelector(page.containerOf(), '[role="menuitem"]', 'Delete')
  await act(async () => {
    del.click()
    await settle()
  })
}

async function openTaskDeleteFromPanel(page: { containerOf: () => HTMLElement }) {
  const card = bySelector(page.containerOf(), 'button.card', 'Ship it')
  await act(async () => {
    card.click()
    await settle()
  })
  const more = bySelector(page.containerOf(), 'aside.task-panel button[aria-label="More"]')
  await act(async () => {
    more.click()
    await settle()
  })
  const del = bySelector(page.containerOf(), 'aside.task-panel [role="menuitem"]', 'Delete')
  await act(async () => {
    del.click()
    await settle()
  })
}

const scheduledProps = () => ({ bots: [{ name: 'default', title: 'Default' }], connected: true, profile: null, onProfile: () => {}, tiles: [], onOpenRun: () => {}, segment: null })

describe('a destructive confirmation across a shown-dashboard switch (issue 1458)', () => {
  it('Scheduled: the delete confirmation goes with the page, so no late answer reaches the newly shown Hermes', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.ScheduledJobs, scheduledProps())

    await page.draw(A)
    expect(text(page.containerOf())).toContain('A brief')
    await openJobDelete(page)
    expect(text(dialogs.container)).toContain('Delete scheduled job?')
    expect(text(dialogs.container)).toContain('A brief')

    // Main jumps the window to B (pairing.ts:143), so the Shell remounts and this page goes with it.
    await page.draw(B)
    expect(text(page.containerOf())).toContain('B brief')
    expect(text(dialogs.container)).not.toContain('Delete scheduled job?')

    for (let i = 0; i < 6; i++) await settle()
    expect(deletes()).toHaveLength(0)
    expect(jobsByHost[A].some(row => row.id === 'job-a1')).toBe(true)
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Scheduled control: with no switch the same confirmation still deletes the job on its own Hermes', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.ScheduledJobs, scheduledProps())

    await page.draw(A)
    await openJobDelete(page)
    await act(async () => {
      confirmButton().click()
      await settle()
      await settle()
    })
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0].host).toBe(A)
    expect(deletes()[0].path).toContain('job-a1')
    expect(jobsByHost[A].some(row => row.id === 'job-a1')).toBe(false)
    expect(text(page.containerOf())).not.toContain('A brief')
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Board: a task delete asked from its card menu goes with the board page too', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.KanbanBoard, { connected: true, bots: [], tiles: [], segment: null })

    await page.draw(A)
    expect(text(page.containerOf())).toContain('Ship it')
    await openTaskDeleteFromCard(page)
    expect(text(dialogs.container)).toContain('Delete task?')

    await page.draw(B)
    expect(text(page.containerOf())).toContain('B task')
    expect(text(dialogs.container)).not.toContain('Delete task?')

    for (let i = 0; i < 6; i++) await settle()
    expect(deletes()).toHaveLength(0)
    expect(tasksByHost[A].some(row => row.id === 'task-a1')).toBe(true)
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Board: a task delete asked from the task panel goes with the board page too', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.KanbanBoard, { connected: true, bots: [], tiles: [], segment: null })

    await page.draw(A)
    await openTaskDeleteFromPanel(page)
    expect(text(dialogs.container)).toContain('Delete task?')

    await page.draw(B)
    expect(text(page.containerOf())).toContain('B task')
    expect(text(dialogs.container)).not.toContain('Delete task?')

    for (let i = 0; i < 6; i++) await settle()
    expect(deletes()).toHaveLength(0)
    expect(tasksByHost[A].some(row => row.id === 'task-a1')).toBe(true)
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Board control: with no switch the panel delete still removes the task on its own Hermes', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.KanbanBoard, { connected: true, bots: [], tiles: [], segment: null })

    await page.draw(A)
    await openTaskDeleteFromPanel(page)
    await act(async () => {
      confirmButton().click()
      await settle()
      await settle()
    })
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0].host).toBe(A)
    expect(deletes()[0].path).toContain('task-a1')
    expect(tasksByHost[A]).toHaveLength(0)
    dialogs.unmount()
    page.unmount()
  }, 20_000)
})
