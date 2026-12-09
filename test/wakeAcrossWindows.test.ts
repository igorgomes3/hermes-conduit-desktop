import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The wake phrase across windows that run the Shell (issue #1480): one global listener hears every
// window's phrases, and a heard phrase reaches the window that asked for it, with its own index.
const env = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void

  class FakeWebContents {
    readonly id: number
    destroyed = false
    private listeners = new Map<string, Listener[]>()
    constructor(id: number) {
      this.id = id
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    send(channel: string, value: unknown): void {
      env.sent.push({ to: this.id, channel, value })
    }
    on(event: string, cb: Listener): void {
      const list = this.listeners.get(event) ?? []
      list.push(cb)
      this.listeners.set(event, list)
    }
    once(event: string, cb: Listener): void {
      const wrapped: Listener = (...args: unknown[]) => {
        const list = this.listeners.get(event) ?? []
        const at = list.indexOf(wrapped)
        if (at >= 0) list.splice(at, 1)
        cb(...args)
      }
      this.on(event, wrapped)
    }
    emit(event: string, ...args: unknown[]): void {
      for (const cb of [...(this.listeners.get(event) ?? [])]) cb(...args)
    }
  }

  class FakeWindow {
    readonly webContents: FakeWebContents
    destroyed = false
    focused = false
    private listeners = new Map<string, Listener[]>()
    constructor(id: number) {
      this.webContents = new FakeWebContents(id)
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    on(event: string, cb: Listener): void {
      const list = this.listeners.get(event) ?? []
      list.push(cb)
      this.listeners.set(event, list)
    }
    emit(event: string, ...args: unknown[]): void {
      for (const cb of [...(this.listeners.get(event) ?? [])]) cb(...args)
    }
    loadFile(): Promise<void> {
      queueMicrotask(() => this.webContents.emit('did-finish-load'))
      return Promise.resolve()
    }
    loadURL(): Promise<void> {
      return this.loadFile()
    }
    destroy(): void {
      this.destroyed = true
      this.webContents.destroyed = true
      this.emit('closed')
    }
  }

  const state = { home: '' }
  const windows: FakeWindow[] = []
  const handles = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const events = new Map<string, Listener[]>()
  const sent: { to: number; channel: string; value: unknown }[] = []
  let nextId = 100

  const makeWindow = (): FakeWindow => {
    const window = new FakeWindow(nextId++)
    windows.push(window)
    return window
  }

  const BrowserWindow = Object.assign(
    function () {
      return makeWindow()
    },
    {
      getAllWindows: () => windows,
      getFocusedWindow: () => windows.find(window => window.focused) ?? null
    }
  )

  const electronStub = {
    app: { getPath: () => state.home, on: () => undefined },
    BrowserWindow,
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        handles.set(channel, fn)
      },
      on: (channel: string, fn: Listener) => {
        const list = events.get(channel) ?? []
        list.push(fn)
        events.set(channel, list)
      }
    },
    net: {
      fetch: async () => {
        throw new Error('no network in the test')
      }
    },
    protocol: { handle: () => undefined }
  }

  return { state, windows, handles, events, sent, makeWindow, electronStub }
})

vi.mock('electron', () => env.electronStub)

async function harness() {
  const home = mkdtempSync(join(tmpdir(), 'wake-1480-'))
  env.state.home = home
  const dir = join(home, 'wake-model')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'model.json'), JSON.stringify({ lang: 'en', name: 'vosk-model-small-en-us-0.15', label: 'English' }))
  writeFileSync(join(dir, 'model.tar.gz'), 'abcde')
  env.sent.length = 0
  env.windows.length = 0
  env.events.clear()
  env.handles.clear()

  vi.resetModules()
  const { registerWake } = await import('../src/main/wake')
  const { IPC } = await import('../src/shared/ipc')

  const mainWindow = env.makeWindow()
  const dashboard = env.makeWindow()
  const { isListener } = registerWake() as unknown as { isListener: (window: unknown) => boolean }
  const listen = (window: { webContents: unknown }, phrases: string[] | null) => {
    for (const fn of env.events.get(IPC.wakeListen) ?? []) fn({ sender: window.webContents }, phrases)
  }
  const report = (contents: unknown, value: unknown) => {
    for (const fn of env.events.get(IPC.wakeReport) ?? []) fn({ sender: contents }, value)
  }
  const flush = () => new Promise(resolve => setTimeout(resolve, 20))
  const ask = async (window: { webContents: unknown }, phrases: string[] | null) => {
    listen(window, phrases)
    await flush()
  }
  return { IPC, mainWindow, dashboard, listen, ask, report, flush, isListener }
}

const phrasesHeard = (ipc: { wakePhrases: string }) => env.sent.filter(s => s.channel === ipc.wakePhrases).map(s => s.value)
const heard = (ipc: { wakeHeard: string }) => env.sent.filter(s => s.channel === ipc.wakeHeard)

describe('the wake phrase across windows that run the Shell', () => {
  beforeEach(() => {
    env.sent.length = 0
  })

  it('listens for every window’s phrases at once, not the last window’s alone', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one', 'hey ana two'])
    expect(env.windows.filter(h.isListener).length).toBe(1)
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey ana one', 'hey ana two'])

    await h.ask(h.dashboard, ['hey bob one'])
    expect(env.windows.filter(h.isListener).length).toBe(1)
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey ana one', 'hey ana two', 'hey bob one'])
  })

  it('gives a heard phrase back to the window that asked, with that window’s own index', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one', 'hey ana two'])
    await h.ask(h.dashboard, ['hey bob one', 'hey bob two'])
    const listener = env.windows.find(h.isListener)!

    h.report(listener.webContents, { kind: 'heard', index: 3 })
    await h.flush()
    expect(heard(h.IPC).map(s => ({ to: s.to, index: s.value }))).toEqual([{ to: h.dashboard.webContents.id, index: 1 }])

    env.sent.length = 0
    h.report(listener.webContents, { kind: 'heard', index: 1 })
    await h.flush()
    expect(heard(h.IPC).map(s => ({ to: s.to, index: s.value }))).toEqual([{ to: h.mainWindow.webContents.id, index: 1 }])

    env.sent.length = 0
    h.report(listener.webContents, { kind: 'heard', index: 2 })
    await h.flush()
    expect(heard(h.IPC).map(s => ({ to: s.to, index: s.value }))).toEqual([{ to: h.dashboard.webContents.id, index: 0 }])
  })

  it('wakes the focused window where two windows asked for the same phrase', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey same one'])
    await h.ask(h.dashboard, ['hey same one'])
    // One phrase asked for twice is listened for once.
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey same one'])
    const listener = env.windows.find(h.isListener)!

    h.dashboard.focused = true
    h.report(listener.webContents, { kind: 'heard', index: 0 })
    await h.flush()
    expect(heard(h.IPC).map(s => s.to)).toEqual([h.dashboard.webContents.id])

    h.dashboard.focused = false
    h.mainWindow.focused = true
    env.sent.length = 0
    h.report(listener.webContents, { kind: 'heard', index: 0 })
    await h.flush()
    expect(heard(h.IPC).map(s => s.to)).toEqual([h.mainWindow.webContents.id])

    // With neither window focused, the one that asked first wakes.
    h.mainWindow.focused = false
    env.sent.length = 0
    h.report(listener.webContents, { kind: 'heard', index: 0 })
    await h.flush()
    expect(heard(h.IPC).map(s => s.to)).toEqual([h.mainWindow.webContents.id])
  })

  it('keeps listening for a window that goes quiet until every window has', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one'])
    await h.ask(h.dashboard, ['hey bob one'])
    const listener = env.windows.find(h.isListener)!

    // A dashboard window starts a call: App.tsx gates wakePhrases on `calling`, so it sends null.
    await h.ask(h.dashboard, null)
    expect(listener.isDestroyed()).toBe(false)
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey ana one'])

    await h.ask(h.mainWindow, null)
    expect(listener.isDestroyed()).toBe(true)
    expect(env.windows.filter(h.isListener).length).toBe(0)
  })

  it('drops a closed window’s phrases and keeps the others', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one'])
    await h.ask(h.dashboard, ['hey bob one'])

    h.dashboard.webContents.destroyed = true
    h.dashboard.webContents.emit('destroyed')
    await h.flush()
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey ana one'])
  })

  it('sends the model’s and the listener’s state to a dashboard window too, never to the listener', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one'])
    const listener = env.windows.find(h.isListener)!

    const listenStates = env.sent.filter(s => s.channel === h.IPC.wakeListener)
    expect(listenStates.map(s => s.to)).toContain(h.mainWindow.webContents.id)
    expect(listenStates.map(s => s.to)).toContain(h.dashboard.webContents.id)
    expect(listenStates.map(s => s.to)).not.toContain(listener.webContents.id)

    env.sent.length = 0
    await env.handles.get(h.IPC.wakeModels)!({ sender: h.dashboard.webContents })
    h.report(listener.webContents, { kind: 'listening' })
    await h.flush()
    const changed = env.sent.filter(s => s.channel === h.IPC.wakeModelsChanged || s.channel === h.IPC.wakeListener)
    expect(changed.map(s => s.to)).toContain(h.dashboard.webContents.id)
    expect(changed.map(s => s.to)).not.toContain(listener.webContents.id)
  })

  it('ignores a heard report from a page that is not the listener', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one'])
    env.sent.length = 0
    h.report(h.dashboard.webContents, { kind: 'heard', index: 0 })
    await h.flush()
    expect(heard(h.IPC)).toEqual([])
  })

  it('CONTROL: with one window only, the heard index comes back unchanged', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one', 'hey ana two'])
    const listener = env.windows.find(h.isListener)!
    h.report(listener.webContents, { kind: 'heard', index: 1 })
    await h.flush()
    expect(heard(h.IPC).map(s => ({ to: s.to, index: s.value }))).toEqual([{ to: h.mainWindow.webContents.id, index: 1 }])
    expect(phrasesHeard(h.IPC).at(-1)).toEqual(['hey ana one', 'hey ana two'])
  })

  it('ignores an index no window asked for', async () => {
    const h = await harness()
    await h.ask(h.mainWindow, ['hey ana one'])
    const listener = env.windows.find(h.isListener)!
    env.sent.length = 0
    h.report(listener.webContents, { kind: 'heard', index: 7 })
    await h.flush()
    expect(heard(h.IPC)).toEqual([])
  })
})

describe('whose phrase a heard index belongs to', () => {
  const page = (id: number, dead = false) => ({ id, isDestroyed: () => dead, send: () => undefined })

  it('lists every window’s phrases once, in the order the windows asked', async () => {
    const { listeningPhrases } = await import('../src/main/wakeWants')
    expect(
      listeningPhrases([
        { page: page(1), phrases: ['one', 'two'] },
        { page: page(2), phrases: ['two', 'three'] }
      ])
    ).toEqual(['one', 'two', 'three'])
  })

  it('gives the index in the owner’s own list, and skips an owner that is gone', async () => {
    const { wakeOwner } = await import('../src/main/wakeWants')
    const gone = page(1, true)
    const alive = page(2)
    const wants = [
      { page: gone, phrases: ['same'] },
      { page: alive, phrases: ['other', 'same'] }
    ]
    expect(wakeOwner(wants, 0, null)).toMatchObject({ page: alive, index: 1 })
    expect(wakeOwner(wants, 5, null)).toBeNull()
  })
})
