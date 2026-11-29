import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  type IpcMainInvokeEvent
} from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type AppId,
  type ThemeSnapshot
} from '@airship/contract'
import {
  identityMismatch,
  needScopeString,
  needString,
  unknownApp,
  unknownSender
} from '@airship/contract'
import {
  metaOf,
  isKnownApp
} from './services/appRegistry'
import {
  appCacheDir,
  appDataDir,
  paths
} from './services/paths'
import { settings } from './services/settings'
import { log } from './services/logging'
import { backendHost } from './services/backendHost'
import { trayService } from './services/tray'
import { bringAppToFront, ownerOfContents } from './windows'
import type {
  NotifyOptions,
  OpenFilesOptions,
  SaveFileOptions,
  TrayState
} from '@airship/contract'

/**
 * IPC registration. Everything the renderer can touch is funneled through here.
 *
 * Two gates, both required:
 *   1. `assertSender` — reverse-look-up which app owns the window from
 *      event.sender. No owner means a stray window: reject.
 *   2. `assertApp`    — the app argument must equal the owner. **Identity is
 *      injected by preload; an app cannot change it, and even if it did, it
 *      still would not match here.**
 *
 * Files and external programs are not this layer's business: an app that needs
 * the disk hands the work to the backend process it ships in its own package
 * (Node side, the `backend.js` convention); the runtime only starts and stops it.
 */

function senderOwner(event: IpcMainInvokeEvent): string {
  const owner = ownerOfContents(event.sender.id)
  if (!owner) throw new Error(unknownSender())
  return owner
}

/** App-side call: the owner must be a registered app */
function assertApp(event: IpcMainInvokeEvent, appArg: unknown): AppId {
  const owner = senderOwner(event)
  if (appArg !== owner) {
    // Log wording pinned by bridge.md / docs/specs/index.md — keep verbatim
    log.error(owner, 'Identity mismatch: request rejected', { claimed: String(appArg) })
    throw new Error(identityMismatch(owner, String(appArg)))
  }
  if (!isKnownApp(appArg)) throw new Error(unknownApp(appArg))
  return appArg
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(needString(label, value))
  }
  return value
}

function ownWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  const win = BrowserWindow.fromWebContents(event.sender)
  return win && !win.isDestroyed() ? win : null
}

/** This app's theme record: stored in its own settings file; the runtime holds no global theme */
export function readThemeFor(owner: string): ThemeSnapshot {
  const stored = settings.get<{ mode?: ThemeSnapshot['mode'] }>(owner, 'theme', {})
  const mode = stored.mode ?? 'system'
  return { mode, resolved: resolveMode(owner, mode) }
}

function resolveMode(owner: string, mode: ThemeSnapshot['mode']): 'light' | 'dark' {
  if (mode !== 'system') return mode
  // The main process has no matchMedia, and reading the Windows registry is too
  // brittle; the renderer computes it. This is only a fallback seed for new
  // windows — the renderer's first frame corrects it with its own matchMedia
  return settings.get<'light' | 'dark'>(owner, 'lastResolved', 'light')
}

export function registerIpc(options: { shotMode?: boolean } = {}): void {
  const handle = (
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown | Promise<unknown>
  ): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { ok: true, value: await fn(event, ...args) }
      } catch (err) {
        // Wrap uniformly so the renderer reads a human cause instead of
        // "Error invoking remote method"
        const message = err instanceof Error ? err.message : String(err)
        log.error('runtime', `${channel} failed`, { message })
        return { ok: false, error: message }
      }
    })
  }

  /* ---------- App side: identity and paths ---------- */

  handle('runtime:paths', (event, appArg: unknown) => {
    const id = assertApp(event, appArg)
    const p = paths()
    return {
      data: appDataDir(id),
      cache: appCacheDir(id),
      root: p.root,
      platform: process.platform,
      runtimeVersion: app.getVersion()
    }
  })

  handle('theme:get', (event) => {
    return readThemeFor(senderOwner(event))
  })

  /**
   * Change this app's theme record. Part of the window chrome (same family as
   * minimize/close), not the settings surface: the theme record must always be
   * changeable even if the app never touches settings.
   * Writes only this app's settings file and does not broadcast — one app, one
   * window, so there is no "other windows follow" to speak of.
   */
  handle('theme:set', (event, mode: unknown, resolvedHint: unknown) => {
    const owner = senderOwner(event)
    const next = assertNonEmptyString(mode, 'mode') as ThemeSnapshot['mode']
    if (!['light', 'dark', 'system'].includes(next)) throw new Error(`Unrecognized theme mode: ${next}`)
    settings.set(owner, 'theme', { mode: next })

    const fallback = readThemeFor(owner).resolved
    const resolved =
      next === 'system'
        ? resolvedHint === 'dark' || resolvedHint === 'light'
          ? resolvedHint
          : settings.get<'light' | 'dark'>(owner, 'lastResolved', fallback)
        : next

    settings.set(owner, 'lastResolved', resolved)
    return { mode: next, resolved } satisfies ThemeSnapshot
  })

  /* ---------- Settings ---------- */

  handle('settings:get', (event, scope: unknown, key: unknown, fallback: unknown) => {
    const id = scopeOf(event, scope)
    return settings.get(id, assertNonEmptyString(key, 'key'), fallback)
  })

  handle('settings:set', (event, scope: unknown, key: unknown, value: unknown) => {
    const id = scopeOf(event, scope)
    settings.set(id, assertNonEmptyString(key, 'key'), value)
  })

  handle('settings:dump', (event, scope: unknown) => {
    const id = scopeOf(event, scope)
    return settings.dump(id)
  })

  /* ---------- Dialogs ---------- */

  handle('dialog:openFiles', async (event, appArg: unknown, options: unknown) => {
    assertApp(event, appArg)
    const win = ownWindow(event)
    const opts = (options ?? {}) as OpenFilesOptions
    const result = await dialog.showOpenDialog(win!, {
      title: opts.title ?? 'Open files',
      filters: opts.filters,
      properties: opts.multiple === false ? ['openFile'] : ['openFile', 'multiSelections']
    })
    if (result.canceled) return null
    return result.filePaths
  })

  handle('dialog:openDirectory', async (event, appArg: unknown, options: unknown) => {
    assertApp(event, appArg)
    const win = ownWindow(event)
    const opts = (options ?? {}) as { title?: string }
    const result = await dialog.showOpenDialog(win!, {
      title: opts.title ?? 'Open folder',
      properties: ['openDirectory']
    })
    if (result.canceled) return null
    return result.filePaths[0] ?? null
  })

  handle('dialog:saveFile', async (event, appArg: unknown, options: unknown) => {
    assertApp(event, appArg)
    const win = ownWindow(event)
    const opts = (options ?? {}) as SaveFileOptions
    const result = await dialog.showSaveDialog(win!, {
      title: opts.title ?? 'Save as',
      defaultPath: opts.defaultPath,
      filters: opts.filters
    })
    if (result.canceled) return null
    return result.filePath ?? null
  })

  /* ---------- Backend: the process follows its window; events go back only to the owning window ---------- */

  handle('backend:invoke', async (event, appArg: unknown, method: unknown, payload: unknown) => {
    const id = assertApp(event, appArg)
    // No gate here: whether a backend exists is judged by the package shape, and
    // when backendHost cannot start it reads exactly that convention
    const m = assertNonEmptyString(method, 'method')
    // Backend errors propagate verbatim: what the app catches is its own backend's sentence
    return backendHost.invoke(id, m, payload)
  })

  /* ---------- Tray ---------- */

  handle('tray:set', (event, appArg: unknown, state: unknown) => {
    const id = assertApp(event, appArg)
    const s = state as TrayState
    if (!s || typeof s.tooltip !== 'string') throw new Error('state.tooltip must be a string')
    trayService.set(id, s, () => bringAppToFront(id))

    // In shot mode write the tray icon to disk: capturePage cannot see the system
    // tray, and without this "did the icon really render" is only a matter of
    // trusting the code
    if (options.shotMode && s.iconDataUrl) {
      try {
        const base64 = s.iconDataUrl.slice(s.iconDataUrl.indexOf(',') + 1)
        mkdirSync(join(process.cwd(), 'shots'), { recursive: true })
        writeFileSync(join(process.cwd(), 'shots', `tray-${id}.png`), Buffer.from(base64, 'base64'))
      } catch {
        /* failing to save it does not affect the feature */
      }
    }
  })

  handle('tray:clear', (event, appArg: unknown) => {
    trayService.clear(assertApp(event, appArg))
  })

  /* ---------- Notifications ---------- */

  handle('notify:show', (event, appArg: unknown, options: unknown) => {
    const id = assertApp(event, appArg)
    const o = options as NotifyOptions
    if (!o || typeof o.title !== 'string') throw new Error('options.title must be a string')
    if (!Notification.isSupported()) return
    new Notification({ title: o.title, body: o.body ?? '', silent: o.silent ?? false }).show()
  })

  /* ---------- Logging ---------- */

  for (const level of ['info', 'warn', 'error'] as const) {
    handle(`log:${level}`, (event, appArg: unknown, message: unknown, detail: unknown) => {
      const id = assertApp(event, appArg)
      log[level](id, typeof message === 'string' ? message : String(message), detail)
    })
  }

  /* ---------- Window: acts on the sender itself ---------- */

  handle('window:minimize', (event) => {
    senderOwner(event)
    ownWindow(event)?.minimize()
  })

  handle('window:toggleMaximize', (event) => {
    senderOwner(event)
    const win = ownWindow(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  handle('window:close', (event) => {
    senderOwner(event)
    ownWindow(event)?.close()
  })

  handle('window:isMaximized', (event) => {
    senderOwner(event)
    return ownWindow(event)?.isMaximized() ?? false
  })

  // The app hands "what it is showing" to the title bar's middle; the taskbar side reads "app name · that text"
  handle('window:setTitle', (event, title: unknown) => {
    const owner = senderOwner(event)
    const win = ownWindow(event)
    if (!win) return
    const base = metaOf(owner)?.name ?? String(owner)
    const sub = typeof title === 'string' && title.trim() ? title.trim() : null
    win.setTitle(sub ? `${base} · ${sub}` : base)
  })

  /* ---------- Shot-mode only: test hooks ----------
   *
   * Registered only under AIRSHIP_SHOT. On a normal launch this channel does not
   * exist: a renderer call gets "no handler" outright, never a silent pass.
   */
  if (options.shotMode) {
    ipcMain.on('shot:dbg', (_e, message: unknown) => {
      log.info('runtime', `dbg: ${String(message)}`)
    })
  }
}

/* ================= Helpers ================= */

function scopeOf(event: IpcMainInvokeEvent, scope: unknown): AppId {
  const owner = senderOwner(event)
  if (typeof scope !== 'string') throw new Error(needScopeString())
  if (scope !== owner) throw new Error(identityMismatch(owner, scope))
  if (!isKnownApp(scope)) throw new Error(unknownApp(scope))
  return scope
}
