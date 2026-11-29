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
 * IPC 注册。渲染进程能碰到的东西都在这里，一处收口。
 *
 * 两道闸，缺一不可：
 *   1. `assertSender` —— 从 event.sender 反查这个窗口归属哪个应用。查不到就是野窗口，拒。
 *   2. `assertApp`    —— 调用方传来的 app 必须等于归属。**身份由 preload 注入，
 *      应用改不了；就算改了，这里也对不上。**
 *
 * 文件与外部程序都不归这层管：应用要动磁盘就交给随包自带的后台进程（Node 侧，
 * `backend.js` 那条约定），runtime 只负责起停它。
 */

function senderOwner(event: IpcMainInvokeEvent): string {
  const owner = ownerOfContents(event.sender.id)
  if (!owner) throw new Error(unknownSender())
  return owner
}

/** 应用侧调用：归属必须是某个已注册应用 */
function assertApp(event: IpcMainInvokeEvent, appArg: unknown): AppId {
  const owner = senderOwner(event)
  if (appArg !== owner) {
    log.error(owner, '身份不匹配，已拒绝', { claimed: String(appArg) })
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

/** 本应用的主题档：落在它自己那份设置文件里，runtime 不持有全局主题 */
export function readThemeFor(owner: string): ThemeSnapshot {
  const stored = settings.get<{ mode?: ThemeSnapshot['mode'] }>(owner, 'theme', {})
  const mode = stored.mode ?? 'system'
  return { mode, resolved: resolveMode(owner, mode) }
}

function resolveMode(owner: string, mode: ThemeSnapshot['mode']): 'light' | 'dark' {
  if (mode !== 'system') return mode
  // 主进程没有 matchMedia，用 Windows 注册表那套太脆；交给渲染侧算，
  // 这里只在需要给新窗口初值时兜底，渲染侧首帧会用自己的 matchMedia 纠正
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
        // 统一包一层，渲染侧拿到的是可读的中文原因，而不是 "Error invoking remote method"
        const message = err instanceof Error ? err.message : String(err)
        log.error('runtime', `${channel} 失败`, { message })
        return { ok: false, error: message }
      }
    })
  }

  /* ---------- 应用侧：身份与路径 ---------- */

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
   * 改本应用的主题档。窗口观感的一部分（与最小化/关闭同族），不走 settings 面：
   * 主题档永远换得了，哪怕应用一行设置都不碰。
   * 只写本应用那份设置文件，不广播——一个应用只有一个窗口，没有"别的窗口跟着换"这回事。
   */
  handle('theme:set', (event, mode: unknown, resolvedHint: unknown) => {
    const owner = senderOwner(event)
    const next = assertNonEmptyString(mode, 'mode') as ThemeSnapshot['mode']
    if (!['light', 'dark', 'system'].includes(next)) throw new Error(`不认识的主题档：${next}`)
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

  /* ---------- 设置 ---------- */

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

  /* ---------- 对话框 ---------- */

  handle('dialog:openFiles', async (event, appArg: unknown, options: unknown) => {
    assertApp(event, appArg)
    const win = ownWindow(event)
    const opts = (options ?? {}) as OpenFilesOptions
    const result = await dialog.showOpenDialog(win!, {
      title: opts.title ?? '选择文件',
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
      title: opts.title ?? '选择文件夹',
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
      title: opts.title ?? '保存到',
      defaultPath: opts.defaultPath,
      filters: opts.filters
    })
    if (result.canceled) return null
    return result.filePath ?? null
  })

  /* ---------- 后端程序：进程随窗口走，事件只回归属窗口 ---------- */

  handle('backend:invoke', async (event, appArg: unknown, method: unknown, payload: unknown) => {
    const id = assertApp(event, appArg)
    // 不设闸：有没有后端归包形状判，backendHost 起不来时念的就是那条约定
    const m = assertNonEmptyString(method, 'method')
    // 后端回的错误原样上抛：应用 catch 到的就是它自己后端写的那句话
    return backendHost.invoke(id, m, payload)
  })

  /* ---------- 托盘 ---------- */

  handle('tray:set', (event, appArg: unknown, state: unknown) => {
    const id = assertApp(event, appArg)
    const s = state as TrayState
    if (!s || typeof s.tooltip !== 'string') throw new Error('state.tooltip 必须是字符串')
    trayService.set(id, s, () => bringAppToFront(id))

    // 截图模式下把托盘图标落盘：capturePage 截不到系统托盘，
    // 不然"图标真的画出来了没有"这件事就只能靠相信代码
    if (options.shotMode && s.iconDataUrl) {
      try {
        const base64 = s.iconDataUrl.slice(s.iconDataUrl.indexOf(',') + 1)
        mkdirSync(join(process.cwd(), 'shots'), { recursive: true })
        writeFileSync(join(process.cwd(), 'shots', `tray-${id}.png`), Buffer.from(base64, 'base64'))
      } catch {
        /* 存不下不影响功能 */
      }
    }
  })

  handle('tray:clear', (event, appArg: unknown) => {
    trayService.clear(assertApp(event, appArg))
  })

  /* ---------- 通知 ---------- */

  handle('notify:show', (event, appArg: unknown, options: unknown) => {
    const id = assertApp(event, appArg)
    const o = options as NotifyOptions
    if (!o || typeof o.title !== 'string') throw new Error('options.title 必须是字符串')
    if (!Notification.isSupported()) return
    new Notification({ title: o.title, body: o.body ?? '', silent: o.silent ?? false }).show()
  })

  /* ---------- 日志 ---------- */

  for (const level of ['info', 'warn', 'error'] as const) {
    handle(`log:${level}`, (event, appArg: unknown, message: unknown, detail: unknown) => {
      const id = assertApp(event, appArg)
      log[level](id, typeof message === 'string' ? message : String(message), detail)
    })
  }

  /* ---------- 窗口：作用于发送者自己 ---------- */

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

  // 应用把"正在看什么"交给标题栏中段；任务栏那侧念「应用名 · 书名」
  handle('window:setTitle', (event, title: unknown) => {
    const owner = senderOwner(event)
    const win = ownWindow(event)
    if (!win) return
    const base = metaOf(owner)?.name ?? String(owner)
    const sub = typeof title === 'string' && title.trim() ? title.trim() : null
    win.setTitle(sub ? `${base} · ${sub}` : base)
  })

  /* ---------- 截图模式专用：测试钩子 ----------
   *
   * 只在 AIRSHIP_SHOT 下注册。正常启动时这个频道不存在，
   * 渲染侧调了会直接拿到"没有这个 handler"的错，不会静默放行。
   */
  if (options.shotMode) {
    ipcMain.on('shot:dbg', (_e, message: unknown) => {
      log.info('runtime', `dbg: ${String(message)}`)
    })
  }
}

/* ================= 辅助 ================= */

function scopeOf(event: IpcMainInvokeEvent, scope: unknown): AppId {
  const owner = senderOwner(event)
  if (typeof scope !== 'string') throw new Error(needScopeString())
  if (scope !== owner) throw new Error(identityMismatch(owner, scope))
  if (!isKnownApp(scope)) throw new Error(unknownApp(scope))
  return scope
}
