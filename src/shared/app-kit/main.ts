import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, utilityProcess, type UtilityProcess } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppMeta, ShellEvent } from './index.tsx'
import type { OpenFilesOptions, SaveFileOptions } from './index.tsx'

function fatal(message: string): never {
  dialog.showErrorBox('fluyt', message)
  app.exit(1)
  throw new Error(message)
}

function createSettings(dataDir: string) {
  const file = join(dataDir, 'settings.json')
  let store: Record<string, unknown> = {}
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) store = parsed
    }
  } catch {
    store = {}
  }
  const persist = (): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
    renameSync(tmp, file)
  }
  return {
    get<T>(key: string, fallback: T): T {
      const value = store[key]
      return value === undefined ? fallback : (value as T)
    },
    set(key: string, value: unknown): void {
      if (value === undefined) delete store[key]
      else store[key] = value
      persist()
    },
    dump(): Record<string, unknown> {
      return { ...store }
    }
  }
}

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

function createBackend(options: { dataDir: string; cacheDir: string; sendEvent: (event: unknown) => void }) {
  const backendFile = join(__dirname, 'backend.js')
  let child: UtilityProcess | null = null
  let ready = false
  let starting: Promise<void> | null = null
  let seq = 0
  const pending = new Map<number, Pending>()

  function stop(): void {
    const live = child
    child = null
    ready = false
    starting = null
    if (live) {
      try {
        live.kill()
      } catch {
        /* already gone */
      }
    }
    for (const p of pending.values()) p.reject(new Error('backend process exited'))
    pending.clear()
  }

  function start(): Promise<void> {
    if (ready) return Promise.resolve()
    if (starting) return starting
    if (!existsSync(backendFile)) {
      return Promise.reject(new Error('This app has no backend program'))
    }
    starting = new Promise<void>((resolve, reject) => {
      const proc = utilityProcess.fork(backendFile, [], {
        env: { ...process.env, FLUYT_DATA_DIR: options.dataDir, FLUYT_CACHE_DIR: options.cacheDir },
        stdio: 'pipe'
      })
      child = proc
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        stop()
        reject(new Error('backend program did not become ready in time'))
      }, 10_000)

      proc.on('message', (data: unknown) => {
        const msg = (data ?? {}) as {
          ready?: boolean
          seq?: number
          ok?: boolean
          value?: unknown
          error?: unknown
          event?: boolean
          method?: unknown
          payload?: unknown
          detach?: { id?: unknown; script?: unknown; spec?: unknown }
        }
        if (msg.detach !== undefined && msg.detach !== null) {
          const id = msg.detach.id
          const script = msg.detach.script
          const spec = msg.detach.spec
          if (typeof id !== 'number' || typeof script !== 'string' || typeof spec !== 'string') return
          let replied = false
          const reply = (ok: boolean, error?: string): void => {
            if (replied) return
            replied = true
            try {
              proc.postMessage({ detachAck: id, ok, error })
            } catch {
              /* backend already gone */
            }
          }
          try {
            mkdirSync(options.cacheDir, { recursive: true })
            if (process.platform === 'win32') {
              // A plain detached PowerShell exits immediately on Windows (DETACHED_PROCESS) and a direct
              // child is killed with the app, so route through `cmd /c start /b`; paths go via env vars.
              const launcher = join(options.cacheDir, 'detach-launch.cmd')
              writeFileSync(
                launcher,
                '@echo off\r\nstart "" /b powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%FLUYT_DETACH_SCRIPT%" "%FLUYT_DETACH_SPEC%"\r\n',
                'ascii'
              )
              const helper = spawn('cmd.exe', ['/d', '/c', launcher], {
                detached: false,
                stdio: 'ignore',
                windowsHide: true,
                env: { ...process.env, FLUYT_DETACH_SCRIPT: script, FLUYT_DETACH_SPEC: spec }
              })
              helper.once('error', (err) => reply(false, err.message))
              helper.once('spawn', () => {
                helper.unref()
                reply(true)
              })
            } else {
              const helper = spawn('bash', [script, spec], { detached: true, stdio: 'ignore' })
              helper.once('error', (err) => reply(false, err.message))
              helper.once('spawn', () => {
                helper.unref()
                reply(true)
              })
            }
          } catch (err) {
            reply(false, err instanceof Error ? err.message : String(err))
          }
          return
        }
        if (!ready) {
          if (msg.ready === true) {
            ready = true
            if (!settled) {
              settled = true
              clearTimeout(timer)
              resolve()
            }
          }
          return
        }
        if (typeof msg.seq === 'number') {
          const p = pending.get(msg.seq)
          if (!p) return
          pending.delete(msg.seq)
          if (msg.ok === true) p.resolve(msg.value)
          else p.reject(new Error(typeof msg.error === 'string' ? msg.error : `backend call failed: ${p.method}`))
          return
        }
        if (msg.event === true) {
          options.sendEvent({ kind: 'backend:event', method: String(msg.method ?? ''), payload: msg.payload })
        }
      })
      proc.on('exit', () => {
        if (child === proc) {
          child = null
          ready = false
          starting = null
        }
        for (const p of pending.values()) p.reject(new Error('backend process exited'))
        pending.clear()
        options.sendEvent({ kind: 'backend:exited' })
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(new Error('backend process exited before it was ready'))
        }
      })
    }).catch((err: unknown) => {
      starting = null
      throw err
    })
    return starting
  }

  async function invoke(method: string, payload: unknown): Promise<unknown> {
    await start()
    const live = child
    if (!live) throw new Error('backend process is not running')
    const id = ++seq
    return new Promise<unknown>((resolve, reject) => {
      // downloads and installs run through the backend; leave room for slow networks
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`backend call timed out: ${method}`))
      }, 10 * 60_000)
      pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })
      live.postMessage({ seq: id, method, payload })
    })
  }

  return { start, stop, invoke }
}

export function startApp({ meta }: { meta: AppMeta }): void {
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    const dataDir = app.getPath('userData')
    const cacheDir = join(dataDir, 'cache')
    mkdirSync(cacheDir, { recursive: true })
    const appVersion = (() => {
      try {
        return JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')).version as string
      } catch {
        return app.getVersion()
      }
    })()

    const settings = createSettings(dataDir)
    const lastResolved = settings.get<string>('lastResolved', '')
    const darkBackground = lastResolved === 'dark' || (lastResolved !== 'light' && nativeTheme.shouldUseDarkColors)

    const iconPng = join(__dirname, 'icon.png')
    const iconIco = join(__dirname, 'icon.ico')
    const iconPath = process.platform === 'win32' ? iconIco : existsSync(iconPng) ? iconPng : iconIco
    const win = new BrowserWindow({
      width: meta.defaultWidth ?? 960,
      height: meta.defaultHeight ?? 720,
      minWidth: 360,
      minHeight: 280,
      title: meta.name,
      frame: meta.frameless !== true,
      icon: existsSync(iconPath) ? iconPath : undefined,
      backgroundColor: darkBackground ? '#1b1d23' : '#f5f4f1',
      webPreferences: {
        preload: join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    const backend = createBackend({
      dataDir,
      cacheDir,
      sendEvent: (event) => {
        if (!win.isDestroyed()) win.webContents.send('app:event', event)
      }
    })

    const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
      ipcMain.handle(channel, async (_event, ...args) => {
        try {
          return { ok: true, value: await fn(...args) }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      })
    }

    handle('app:paths', () => ({
      data: dataDir,
      cache: cacheDir,
      root: app.getPath('home'),
      platform: process.platform,
      runtimeVersion: appVersion
    }))
    handle('app:settings:get', (key, fallback) => settings.get(String(key), fallback))
    handle('app:settings:set', (key, value) => settings.set(String(key), value))
    handle('app:settings:dump', () => settings.dump())
    handle('app:dialog:openFiles', async (options) => {
      const opts = (options ?? {}) as OpenFilesOptions
      const result = await dialog.showOpenDialog(win, {
        title: opts.title ?? 'Open files',
        filters: opts.filters,
        properties: opts.multiple === false ? ['openFile'] : ['openFile', 'multiSelections']
      })
      return result.canceled ? null : result.filePaths
    })
    handle('app:dialog:openDirectory', async (options) => {
      const opts = (options ?? {}) as { title?: string }
      const result = await dialog.showOpenDialog(win, {
        title: opts.title ?? 'Open folder',
        properties: ['openDirectory']
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    })
    handle('app:dialog:saveFile', async (options) => {
      const opts = (options ?? {}) as SaveFileOptions
      const result = await dialog.showSaveDialog(win, {
        title: opts.title ?? 'Save as',
        defaultPath: opts.defaultPath,
        filters: opts.filters
      })
      return result.canceled ? null : (result.filePath ?? null)
    })
    handle('app:backend:invoke', (method, payload) => backend.invoke(String(method), payload))
    handle('app:window:setTitle', (title) => {
      const text = typeof title === 'string' && title.trim() ? title.trim() : null
      if (!win.isDestroyed()) win.setTitle(text ? `${meta.name} · ${text}` : meta.name)
    })
    handle('app:window:minimize', () => {
      if (!win.isDestroyed()) win.minimize()
    })
    handle('app:window:toggleMaximize', () => {
      if (win.isDestroyed()) return
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    })
    handle('app:window:close', () => {
      if (!win.isDestroyed()) win.close()
    })
    handle('app:window:isMaximized', () => !win.isDestroyed() && win.isMaximized())

    const sendWindowEvent = (event: ShellEvent): void => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('app:event', event)
    }
    win.on('maximize', () => sendWindowEvent({ kind: 'window:maximized', value: true }))
    win.on('unmaximize', () => sendWindowEvent({ kind: 'window:maximized', value: false }))

    win.on('closed', () => backend.stop())
    app.on('before-quit', () => backend.stop())
    const devServerUrl = process.env.FLUYT_DEV_SERVER_URL
    if (devServerUrl) {
      win.loadURL(devServerUrl).catch((err) => fatal(String(err)))
    } else {
      win.loadFile(join(__dirname, 'index.html')).catch((err) => fatal(String(err)))
    }
  })

  app.on('window-all-closed', () => app.quit())
}
