import { existsSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

/**
 * BE-001 ~ BE-014: the channel and lifecycle of an app's own backend program.
 *
 * Same playbook as bridge.test.ts: the **real ipc.ts and the real backend
 * host** run, only the two ends are swapped — electron's `utilityProcess.fork`
 * becomes a programmable fake process (bridge shape per the d.ts: the parent
 * side receives bare messages via `on('message', payload)`, plus
 * `postMessage`/`kill`/`stdout`/`stderr`, not one method more), and window
 * ownership stays on the stand-in ledger. The fake process defaults to
 * "reports ready + echoes", with per-method behavior rewritten by name:
 * `fail` answers with a failure, `hang` never answers — the code under test
 * cannot tell the other side is fake.
 *
 * Crash isolation itself (a real process aborting without dragging the main
 * process down) is the measured tier recorded in the architecture doc;
 * what this pins is "which sentence in-flight calls hear after the process is
 * gone, and whether you can call again afterwards".
 */

const ipc = vi.hoisted(() => new Map<string, (event: unknown, ...args: unknown[]) => unknown>())

const shellState = vi.hoisted(() => ({
  owners: new Map<number, string>(),
  sent: [] as Array<{ owner: string; event: unknown }>
}))

const fake = vi.hoisted(() => ({
  children: [] as Array<FakeBackendChild>,
  autoReady: true,
  nextPid: 9100
}))

/** Parent-side stand-in for the backend process: implements only what utilityProcess really has */
class FakeBackendChild extends EventEmitter {
  killed = false
  readonly stdout = null
  readonly stderr = null
  readonly pid: number
  received: unknown[] = []
  /** "Backend logic": how each parent→child message is handled; test cases may rewrite it */
  handle: (msg: { seq?: number; method?: string; payload?: unknown }) => void

  constructor(
    readonly file: string,
    readonly args: unknown[],
    readonly options: { env?: Record<string, string> }
  ) {
    super()
    this.pid = fake.nextPid++
    this.handle = (m) => {
      if (typeof m.seq !== 'number') return
      if (m.method === 'hang') return
      if (m.method === 'fail') {
        this.send({ seq: m.seq, ok: false, error: 'No such todo' })
        return
      }
      this.send({ seq: m.seq, ok: true, value: m.payload })
    }
  }

  postMessage(message: unknown): void {
    this.received.push(message)
    this.handle(message as never)
  }

  kill(): boolean {
    this.killed = true
    // A real killed process follows up with an exit: if the fake doesn't, the host's teardown chain never lands
    queueMicrotask(() => this.die(null))
    return true
  }

  /** One child → parent message (what the parent receives is the bare payload — the measured shape) */
  send(message: unknown): void {
    this.emit('message', message)
  }

  private dead = false

  die(code: number | null): void {
    if (this.dead) return
    this.dead = true
    this.emit('exit', code)
  }
}

vi.mock('electron', async () => {
  const { join } = await import('node:path')
  const { mkdirSync, rmSync } = await import('node:fs')
  const root = join(__dirname, '.tmp', 'backend-userData')
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    ipcMain: { handle: (channel: string, fn: unknown) => ipc.set(channel, fn as never), on: () => undefined },
    BrowserWindow: Object.assign(class {}, { fromWebContents: () => null }),
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    Notification: class {
      static isSupported(): boolean {
        return false
      }
      show(): void {}
    },
    shell: { openExternal: async () => undefined },
    Menu: { buildFromTemplate: (t: unknown) => t },
    Tray: class {
      on(): void {}
      destroy(): void {}
    },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createEmpty: () => ({ isEmpty: () => true }) },
    utilityProcess: {
      fork: (file: string, args: unknown[], options: { env?: Record<string, string> }) => {
        const child = new FakeBackendChild(file, args, options)
        fake.children.push(child)
        if (fake.autoReady) queueMicrotask(() => child.send({ ready: true }))
        return child
      }
    }
  }
})

vi.mock('../main/windows', () => ({
  ownerOfContents: (id: number) => shellState.owners.get(id) ?? null,
  bringAppToFront: () => undefined,
  sendTo: (owner: string, event: unknown) => {
    shellState.sent.push({ owner, event })
  }
}))

const { registerIpc } = await import('../main/ipc')
const { backendHost, setBackendEmitter, READY_TIMEOUT_SECONDS, INVOKE_TIMEOUT_SECONDS } = await import(
  '../main/services/backendHost'
)
const { registerPackageAt } = await import('../main/services/packageRegistry')
const { packageFixtureRoot, installPackageAt } = await import('./helpers/packages')
const { backendAbsent, backendExited, backendNoAnswer, backendNotReady, identityMismatch, needString } =
  await import('@airship/contract')

registerIpc()
// Backend event routing has the same semantics as main index.ts: emit only tags the owner; which window receives it is decided on the windows side
// (windows is already a stand-in here; sendTo lands in the same ledger)
setBackendEmitter((owner, event) => shellState.sent.push({ owner, event }))

type Envelope<T> = { ok: true; value: T } | { ok: false; error: string }

async function call<T>(channel: string, contentsId: number, ...args: unknown[]): Promise<Envelope<T>> {
  const fn = ipc.get(channel)
  if (!fn) throw new Error(`the main process registered no such channel: ${channel}`)
  return (await fn({ sender: { id: contentsId } }, ...args)) as Envelope<T>
}

function reason<T>(res: Envelope<T>): string {
  expect(res.ok).toBe(false)
  return (res as { error: string }).error
}

function lastChild(): FakeBackendChild {
  const child = fake.children[fake.children.length - 1]
  if (!child) throw new Error('no backend process was started')
  return child
}

/** One macrotask: fork is synchronous, and the ready handshake plus message delivery are only a few microtasks apart — one spin settles them all */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

const VCP = 101
const DAGOGO = 102
const TODO = 104
const NOTE = 106

const base = { description: '带后端的示例应用' }

// Two extra fixtures: the todo / note package roots carry backend.js (presence of a backend is judged by package shape);
// dagogo uses the real-manifest one — fixtures never put app code into the archive, so its package root lacks that entry, which is exactly what BE-001 makes you read back.
const root = packageFixtureRoot()
for (const [id, name] of [
  ['todo', '待办'],
  ['note', '便签']
] as const) {
  const { problems } = registerPackageAt(installPackageAt(root, { ...base, id, name }, { backend: true }))
  if (problems.length > 0) throw new Error(`backend fixture failed to register ${id}: ${problems.join(';')}`)
}

beforeEach(async () => {
  shellState.owners.clear()
  shellState.owners.set(VCP, 'airship-ffmpeg')
  shellState.owners.set(DAGOGO, 'airship-dago')
  shellState.owners.set(TODO, 'todo')
  shellState.owners.set(NOTE, 'note')
  fake.children.length = 0
  fake.autoReady = true
  backendHost.resetForTests()
  // A process reaped by reset follows up with an exit (BE-014: even a reaped one speaks backend:exited) —
  // let that microtask land before clearing the ledger, or a live backend left from the last round leaks into the next case's sent
  await tick()
  shellState.sent.length = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('backend presence is judged by package shape; identity and origin pass the same gate', () => {
  it('BE-001 no backend.js at the package root: the call is refused and the convention is spoken', async () => {
    expect(reason(await call('backend:invoke', DAGOGO, 'airship-dago', 'echo'))).toBe(backendAbsent('airship-dago'))
    expect(fake.children.length, 'without that entry no process should start').toBe(0)
  })

  it('BE-002 calling under another app name is refused', async () => {
    expect(reason(await call('backend:invoke', VCP, 'todo', 'echo'))).toBe(identityMismatch('airship-ffmpeg', 'todo'))
  })

  it('BE-003 an illegal method is read back verbatim', async () => {
    expect(reason(await call('backend:invoke', TODO, 'todo', 0))).toBe(needString('method', 0))
    expect(fake.children.length, 'a call with illegal arguments should not start a process').toBe(0)
  })
})

describe('one call is one request-answer round', () => {
  it('BE-004 on success only the value comes back, and the backend received what the frontend sent', async () => {
    const res = await call<{ t: number }>('backend:invoke', TODO, 'todo', 'echo', { t: 1 })
    expect(res.ok ? res.value : res).toEqual({ t: 1 })
    const msg = lastChild().received[0] as { seq: number; method: string; payload: unknown }
    expect(msg.method).toBe('echo')
    expect(msg.payload).toEqual({ t: 1 })
    expect(typeof msg.seq).toBe('number')
  })

  it('BE-005 a failure from the backend reads through verbatim, wrapped in no second layer', async () => {
    const p = call('backend:invoke', TODO, 'todo', 'fail')
    expect(reason(await p)).toBe('No such todo')
  })
})

describe('the backend is its own process; it gets only its app\'s directory family', () => {
  it('BE-007 starting it hands over the three locations verbatim, entry flattened on disk', async () => {
    await call('backend:invoke', TODO, 'todo', 'echo', 1)
    const child = lastChild()
    expect(child.options.env?.AIRSHIP_APP_ID).toBe('todo')
    expect(child.options.env?.AIRSHIP_DATA_DIR.replace(/\\/g, '/')).toMatch(/\.airship\/data\/todo$/)
    expect(child.options.env?.AIRSHIP_CACHE_DIR.replace(/\\/g, '/')).toMatch(/\.airship\/data\/todo\/cache$/)
    expect(child.file.replace(/\\/g, '/')).toMatch(/\.airship\/data\/todo\/backend\/backend\.cjs$/)
    expect(existsSync(child.file), 'fork eats a real file landed on disk').toBe(true)
    expect(readFileSync(child.file, 'utf8'), 'it is the backend entry from the package').toContain('ready')
  })

  it('BE-008 never reporting ready voids the start and leaves no process', async () => {
    fake.autoReady = false
    vi.useFakeTimers()
    const p = call('backend:invoke', TODO, 'todo', 'echo')
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_SECONDS * 1000 + 50)
    expect(reason(await p)).toBe(backendNotReady('todo', READY_TIMEOUT_SECONDS))
    expect(lastChild().killed, 'a half-started mess must not stay').toBe(true)
  })
})

describe('the lifecycle follows the window', () => {
  it('BE-009 backend exits mid-flight; the in-flight call is refused with the method named', async () => {
    const p = call('backend:invoke', TODO, 'todo', 'hang')
    await tick()
    const child = lastChild()
    expect(child.received.length, 'the call was already handed to the backend').toBe(1)
    child.die(134)
    expect(reason(await p)).toBe(backendExited('hang'))
  })

  it('BE-010 calling again after an exit starts a fresh one and succeeds', async () => {
    const p = call('backend:invoke', TODO, 'todo', 'hang')
    await tick()
    const dead = lastChild()
    dead.die(134)
    expect(reason(await p)).toBe(backendExited('hang'))

    const again = await call('backend:invoke', TODO, 'todo', 'echo', 'second')
    expect(again.ok ? again.value : again).toBe('second')
    expect(fake.children.length, 'it is a new process').toBe(2)
    expect(lastChild()).not.toBe(dead)
  })

  it('BE-011 reaping one app\'s backend leaves every other app\'s untouched', async () => {
    await call('backend:invoke', NOTE, 'note', 'echo', 1)
    const noteChild = lastChild()
    const hanging = call('backend:invoke', TODO, 'todo', 'hang')
    await tick()
    const todoChild = lastChild()
    expect(todoChild.received.length, 'the in-flight call is already in todo\'s backend').toBe(1)

    backendHost.kill('todo')
    expect(reason(await hanging)).toBe(backendExited('hang'))
    expect(todoChild.killed).toBe(true)
    expect(noteChild.killed, 'note\'s backend is not todo\'s to manage').toBe(false)
    expect(backendHost.isRunning('note')).toBe(true)
    expect(backendHost.isRunning('todo')).toBe(false)
  })

  it('BE-012 a call that times out is refused alone; the process stays up', async () => {
    vi.useFakeTimers()
    const p = call('backend:invoke', TODO, 'todo', 'hang')
    await vi.advanceTimersByTimeAsync(INVOKE_TIMEOUT_SECONDS * 1000 + 50)
    expect(reason(await p)).toBe(backendNoAnswer('hang', INVOKE_TIMEOUT_SECONDS))
    const child = lastChild()
    expect(child.killed, 'only this one call timed out; the process was not reaped').toBe(false)

    vi.useRealTimers()
    const later = await call('backend:invoke', TODO, 'todo', 'echo', 'ok?')
    expect(later.ok ? later.value : later).toBe('ok?')
    expect(fake.children.length, 'it is still the original process').toBe(1)
  })
})
describe('what the backend pushes goes only to its own window', () => {
  it('BE-013 a backend push routes by ownership and carries no other window', async () => {
    await call('backend:invoke', TODO, 'todo', 'echo', 1)
    lastChild().send({ event: true, method: 'changed', payload: { n: 1 } })
    expect(shellState.sent).toEqual([
      { owner: 'todo', event: { kind: 'backend:event', method: 'changed', payload: { n: 1 } } }
    ])
  })

  it('BE-014 the backend process exiting makes the owning window receive backend:exited', async () => {
    const p = call('backend:invoke', TODO, 'todo', 'hang')
    await tick()
    // The only outcome channel for event-task calls is the event — first let the window genuinely receive one, proving it is listening
    lastChild().send({ event: true, method: 'upload:part', payload: { job: 'j1', name: 'a.txt', done: 1, total: 3 } })
    shellState.sent.length = 0

    lastChild().die(137)
    expect(reason(await p)).toBe(backendExited('hang'))
    expect(shellState.sent, 'in-flight event tasks must be killed on the spot via this event').toEqual([
      { owner: 'todo', event: { kind: 'backend:exited' } }
    ])
  })
})
