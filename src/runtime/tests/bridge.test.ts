import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * BR-001 ~ BR-008：跨进程那一层调用的结果与措辞。
 *
 * 这里跑的是**真的 ipc.ts**：把 electron 的 ipcMain.handle 换成一个能取用 handler 的登记表，
 * 再用假 event.sender 冒充不同窗口去按真 id 调用。窗口管理本身（谁开了什么窗口）用替身顶掉，
 * 那是 `runtime.md` 的事；这本册子只管"调用返回什么、被拒时念哪句"。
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

/** 以某个窗口的身份调一条通道 */
async function call<T>(channel: string, contentsId: number, ...args: unknown[]): Promise<Envelope<T>> {
  const fn = ipc.get(channel)
  if (!fn) throw new Error(`主进程没登记这条通道：${channel}`)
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

/** 取错误原因：契约方法失败时应用 catch 到的就是这句 */
function reason<T>(res: Envelope<T>): string {
  expect(res.ok).toBe(false)
  return (res as { error: string }).error
}

describe('调用只返回信封，失败必须是中文句子', () => {
  it('BR-001 办成了只把值交给应用', async () => {
    const res = await call<{ data: string }>('runtime:paths', VCP, 'airship-ffmpeg')
    expect(res.ok).toBe(true)
    const value = (res as { value: { data: string; cache: string; platform: string } }).value
    expect(value.data.replace(/\\/g, '/')).toMatch(/\.airship\/data\/airship-ffmpeg$/)
    expect(value.cache.replace(/\\/g, '/')).toMatch(/\.airship\/data\/airship-ffmpeg\/cache$/)
  })

  it('BR-002 被拒时应用拿到的是中文原因，不是 Electron 的内部措辞', async () => {
    const res = await call('settings:set', DAGOGO, 'airship-dago', 'prefs', { a: 1 })
    expect(res.ok).toBe(true)

    const bad = await call('settings:set', DAGOGO, 'airship-dago', '', 1)
    const why = reason(bad)
    expect(why).toContain('must be a non-empty string')
    expect(why).not.toContain('Error invoking remote method')
  })

  it('BR-008 参数不合法时把收到的值原样念出来', async () => {
    const why = reason(await call('settings:set', VCP, 'airship-ffmpeg', 0, 1))
    expect(why).toBe('key must be a non-empty string, got 0')
  })
})

describe('身份由 runtime 注入，冒充不了别人', () => {
  it('BR-003 以别的应用名义调用被拒，原因点出归属', async () => {
    const why = reason(await call('runtime:paths', VCP, 'airship-s3'))
    expect(why).toBe('Identity mismatch: this window belongs to airship-ffmpeg, it cannot call as airship-s3')
  })

  it('BR-004 没登记过的来源一律拒', async () => {
    expect(reason(await call('runtime:paths', 4242, 'airship-ffmpeg'))).toBe('Rejected: the caller is not a window registered by the runtime')
  })

  it('退场的那几道频道不再存在（防回流）', () => {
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
