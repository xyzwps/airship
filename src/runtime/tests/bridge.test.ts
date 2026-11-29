import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * BR-001 ~ BR-008: the results and wording of the cross-process call layer.
 *
 * What runs here is the **real ipc.ts**: electron's ipcMain.handle is swapped
 * for a registry the test can pull handlers out of, and a fake event.sender
 * impersonates different windows calling with real ids. Window management
 * itself (who opened what) is replaced by a stand-in — that is `runtime.md`'s
 * business; this book only covers "what a call returns and which sentence it
 * hears when refused".
 */

const ipc = vi.hoisted(() => new Map<string, (event: unknown, ...args: unknown[]) => unknown>())

const io = vi.hoisted(() => ({ pick: [] as string[], save: '', opened: '' }))

const shellState = vi.hoisted(() => ({
  owners: new Map<number, string>()
}))

vi.mock('electron', async () => {
  const { join } = await import('node:path')
  const { mkdirSync, rmSync } = await import('node:fs')
  const root = join(__dirname, '.tmp', 'ipc-userData')
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  const store = io
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    ipcMain: { handle: (channel: string, fn: unknown) => ipc.set(channel, fn as never), on: () => undefined },
    BrowserWindow: Object.assign(class {}, { fromWebContents: () => null }),
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: store.pick }),
      showSaveDialog: async () => ({ canceled: false, filePath: store.save })
    },
    Notification: class {
      static isSupported(): boolean {
        return false
      }
      show(): void {}
    },
    shell: {
      openExternal: async (url: string) => {
        store.opened = url
      }
    },
    Menu: { buildFromTemplate: (t: unknown) => t },
    Tray: class {
      on(): void {}
      setImage(): void {}
      setToolTip(): void {}
      setContextMenu(): void {}
      destroy(): void {}
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => true }),
      createFromDataURL: () => ({ isEmpty: () => true }),
      createEmpty: () => ({ isEmpty: () => true })
    },
    __store: store
  }
})

vi.mock('../main/windows', () => ({
  ownerOfContents: (id: number) => shellState.owners.get(id) ?? null,
  bringAppToFront: () => undefined,
  sendTo: () => undefined
}))

const electronMock = await import('electron')
const { registerIpc } = await import('../main/ipc')

registerIpc()

type Envelope<T> = { ok: true; value: T } | { ok: false; error: string }

/** Call a channel as one window */
async function call<T>(channel: string, contentsId: number, ...args: unknown[]): Promise<Envelope<T>> {
  const fn = ipc.get(channel)
  if (!fn) throw new Error(`the main process registered no such channel: ${channel}`)
  return (await fn({ sender: { id: contentsId } }, ...args)) as Envelope<T>
}

const VCP = 101
const DAGOGO = 102
const BOOKS = 103

beforeEach(() => {
  shellState.owners.clear()
  shellState.owners.set(VCP, 'airship-ffmpeg')
  shellState.owners.set(DAGOGO, 'airship-dago')
  shellState.owners.set(BOOKS, 'airship-reader')
})

/** Pull the failure reason: what the app catches when a contract method fails */
function reason<T>(res: Envelope<T>): string {
  expect(res.ok).toBe(false)
  return (res as { error: string }).error
}

describe('calls return only the envelope; a failure must be a readable sentence', () => {
  it('BR-001 on success the app receives only the value', async () => {
    const res = await call<{ data: string }>('runtime:paths', VCP, 'airship-ffmpeg')
    expect(res.ok).toBe(true)
    const value = (res as { value: { data: string; cache: string; platform: string } }).value
    expect(value.data.replace(/\\/g, '/')).toMatch(/\.airship\/data\/airship-ffmpeg$/)
    expect(value.cache.replace(/\\/g, '/')).toMatch(/\.airship\/data\/airship-ffmpeg\/cache$/)
  })

  it('BR-002 when refused the app gets a human-readable reason, not Electron internals', async () => {
    const res = await call('settings:set', DAGOGO, 'airship-dago', 'prefs', { a: 1 })
    expect(res.ok).toBe(true)

    const bad = await call('settings:set', DAGOGO, 'airship-dago', '', 1)
    const why = reason(bad)
    expect(why).toContain('must be a non-empty string')
    expect(why).not.toContain('Error invoking remote method')
  })

  it('BR-008 an illegal argument is read back verbatim', async () => {
    const why = reason(await call('settings:set', VCP, 'airship-ffmpeg', 0, 1))
    expect(why).toBe('key must be a non-empty string, got 0')
  })
})

describe('identity is injected by the runtime; no impersonating another app', () => {
  it('BR-003 calling under another app name is refused, the reason names the owner', async () => {
    const why = reason(await call('runtime:paths', VCP, 'airship-s3'))
    expect(why).toBe('Identity mismatch: this window belongs to airship-ffmpeg, it cannot call as airship-s3')
  })

  it('BR-004 an unregistered source is always refused', async () => {
    expect(reason(await call('runtime:paths', 4242, 'airship-ffmpeg'))).toBe('Rejected: the caller is not a window registered by the runtime')
  })

  it('retired channels no longer exist (anti-backflow)', () => {
    expect(ipc.has('fs:read')).toBe(false)
    expect(ipc.has('fs:write')).toBe(false)
    expect(ipc.has('fs:stat')).toBe(false)
    expect(ipc.has('fs:list')).toBe(false)
    expect(ipc.has('fs:resolveInData')).toBe(false)
    expect(ipc.has('fs:resolveInShared')).toBe(false)
    expect(ipc.has('clipboard:writeText')).toBe(false)
    expect(ipc.has('clipboard:readText')).toBe(false)
  })
})
