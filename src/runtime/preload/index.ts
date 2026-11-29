import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AirshipBridge,
  AppId,
  NotifyOptions,
  OpenFilesOptions,
  SaveFileOptions,
  ShellEvent,
  ShellEventListener,
  TrayState
} from '@airship/contract'
import { noResult } from '@airship/contract'

/**
 * preload — the single entry the runtime exposes to the renderer process.
 *
 * Rules:
 *   1. Expose only what the protocol declares; never leak ipcRenderer itself.
 *   2. **Identity is injected via the launch argument**: an app window's preload
 *      receives `--airship-app=<id>` and fills it in automatically on every call;
 *      there is no "pass an id" action on the app side, so it cannot impersonate
 *      another app. The main process additionally double-checks by resolving
 *      ownership from event.sender.
 *   3. There is only this one surface: the runtime has no window of its own, so
 *      no second "launcher surface" exists.
 *   4. The main process uniformly returns { ok, value } / { ok, error }; this
 *      unwraps it: return the value on success, throw Error(reason) on failure.
 *   5. Events travel on a single channel, airship:event, dispatched by kind to
 *      this window's subscribers.
 *
 * sandbox: true, so no node modules can be required here — only Electron's
 * renderer-side APIs.
 */

interface Envelope<T> {
  ok: boolean
  value?: T
  error?: string
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as Envelope<T>
  if (!res || res.ok !== true) {
    throw new Error(res?.error ?? noResult(channel))
  }
  return res.value as T
}

/** The app id bound to this window, taken from the launch argument; every window the runtime opens carries it */
function boundApp(): AppId | null {
  const hit = process.argv.find((a) => a.startsWith('--airship-app='))
  return hit ? hit.slice('--airship-app='.length) : null
}

const APP = boundApp()

/** Every app-side call fills in the bound identity; the caller never sees this argument */
function needApp(): AppId {
  if (!APP) throw new Error('This window has no app identity bound to it: preload should only be loaded by runtime app windows')
  return APP
}

const listeners = new Set<ShellEventListener>()

ipcRenderer.on('airship:event', (_e, event: ShellEvent) => {
  for (const fn of [...listeners]) {
    try {
      fn(event)
    } catch (err) {
      // One listener throwing must not affect the other listeners
      console.error('[airship] event listener error', err)
    }
  }
})

const bridge: AirshipBridge = {
  paths: () => call('runtime:paths', needApp()),

  theme: () => call('theme:get'),

  setTheme: (mode, resolvedHint) => call('theme:set', mode, resolvedHint),

  settings: {
    get: <T>(key: string, fallback: T) => call<T>('settings:get', needApp(), key, fallback),
    set: <T>(key: string, value: T) => call<void>('settings:set', needApp(), key, value),
    dump: () => call<Record<string, unknown>>('settings:dump', needApp())
  },

  dialog: {
    openFiles: (options?: OpenFilesOptions) => call<string[] | null>('dialog:openFiles', needApp(), options ?? {}),
    openDirectory: (options?: { title?: string }) =>
      call<string | null>('dialog:openDirectory', needApp(), options ?? {}),
    saveFile: (options?: SaveFileOptions) => call<string | null>('dialog:saveFile', needApp(), options ?? {})
  },

  // Computed in place, not across the bridge: webUtils is Electron's API for sandboxed renderers (a contextBridge function receives the live File object — see official usage)
  files: {
    pathFor: (file: File) => webUtils.getPathForFile(file)
  },

  backend: {
    invoke: <T>(method: string, payload?: unknown) => call<T>('backend:invoke', needApp(), method, payload)
  },

  tray: {
    set: (state: TrayState) => call<void>('tray:set', needApp(), state),
    clear: () => call<void>('tray:clear', needApp())
  },

  notify: {
    show: (options: NotifyOptions) => call<void>('notify:show', needApp(), options)
  },

  log: {
    info: (message: string, detail?: unknown) => call<void>('log:info', needApp(), message, detail),
    warn: (message: string, detail?: unknown) => call<void>('log:warn', needApp(), message, detail),
    error: (message: string, detail?: unknown) => call<void>('log:error', needApp(), message, detail)
  },

  window: {
    minimize: () => call<void>('window:minimize'),
    toggleMaximize: () => call<void>('window:toggleMaximize'),
    close: () => call<void>('window:close'),
    isMaximized: () => call<boolean>('window:isMaximized'),
    setTitle: (title: string | null) => call<void>('window:setTitle', title)
  },

  on: (listener: ShellEventListener) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
}

/** An app window gets only airship (identity already bound); there is no second surface */
contextBridge.exposeInMainWorld('airship', bridge)

/* ---------------- Screenshot-mode hooks ----------------
 *
 * These exist only under AIRSHIP_SHOT; in a normal launch these channels
 * simply do not exist.
 * The old one-window-cycling-through-apps approach is retired: it is
 * multi-window now — the main process opens a window, waits for it to report
 * ready, capturePage, closes it, then the next.
 */
const shotMode = process.argv.includes('--shot') || Boolean(process.env.AIRSHIP_SHOT)
if (shotMode) {
  contextBridge.exposeInMainWorld('__airshipShot', {
    ready: () => ipcRenderer.send('shot:ready'),
    onAutotest: (cb: (payload: { app: string; path: string }) => void) => {
      const handler = (_e: unknown, payload: { app: string; path: string }): void => cb(payload)
      ipcRenderer.on('shot:autotest', handler)
      return () => ipcRenderer.removeListener('shot:autotest', handler)
    },
    /** The app reports ready after registering its autotest listener; the main process waits for this before pushing events */
    listenerReady: (app: string) => ipcRenderer.send('shot:listener', app),
    /** Performance marker: the main process converts it, per window ownership, into relative milliseconds "since the window opened" */
    mark: (name: string) => ipcRenderer.send('shot:mark', name)
  })
}
