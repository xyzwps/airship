import type { AppMeta } from './app.ts'

/**
 * The API contract between the runtime and an app.
 *
 * This is the one important file in airship: everything an app may touch is declared
 * here, and nothing else is reachable. preload exposes exactly this table, and the main
 * process implements exactly this table.
 *
 * Note the nature of the boundary: one app, one window, one renderer process; ownership
 * is resolved by the main process from event.sender. An app never sees ipcRenderer and
 * never impersonates another app. Add an interface at this layer — the implementation
 * (main process) and the bridge (preload) both follow this table.
 */

/**
 * The app id.
 *
 * The value comes from each app's own manifest and is read by the runtime when it
 * registers the package the command line points at. This file deliberately keeps **no
 * list of ids** — that would mean editing the contract for every new app, violating
 * invariant I-5 (adding an app changes no file on the runtime side).
 *
 * The cost is that TS no longer enumerates ids; validation moved to runtime (main
 * process `appRegistry.isKnownApp`). Acceptable: app code never passes its own id — the
 * runtime binds and injects it (see preload).
 */
export type AppId = string

/**
 * Settings scope: one namespace per app, one copy each.
 * The runtime holds no settings screen of its own — window appearance such as theme is
 * stored in the app's own settings file too (written through the `theme:set` window-side
 * channel, not through the app's settings surface).
 */
export type SettingsScope = AppId

/**
 * Running platform. Uses the names from the UI language rather than Node implementation
 * details like `win32` in the manifest. The mapping lives in one place, `platformIdOf`,
 * which both the main process and the test double consult.
 */
export const PLATFORM_IDS = ['windows', 'macos', 'linux'] as const
export type PlatformId = (typeof PLATFORM_IDS)[number]

/** Node's process.platform → the manifest platform name; unrecognized values are 'unknown' */
export function platformIdOf(nodePlatform: string): PlatformId | 'unknown' {
  if (nodePlatform === 'win32') return 'windows'
  if (nodePlatform === 'darwin') return 'macos'
  if (nodePlatform === 'linux') return 'linux'
  return 'unknown'
}

/**
 * How the backend program is described in the UI. Shipping a piece of Node code is a
 * fact read from the package shape (whether the archive root has `backend.js`, see
 * PACKAGE_BACKEND_ENTRY in packageRules.ts); the installer welcome page reads this line
 * aloud, and the wording exists only here.
 */
export const BACKEND_PHRASE = 'runs its bundled backend program'

/** The capability line the installer welcome page reads: only when a backend exists, otherwise nothing is said */
export function backendPhrase(hasBackend: boolean): string {
  return hasBackend ? BACKEND_PHRASE : ''
}

export interface AppPaths {
  /** This app's private data directory; reads and writes land here by default */
  data: string
  /** This app's cache directory, safe to delete and rebuild wholesale at any time */
  cache: string
  /** The airship home directory (`~/.airship`): this family's data and logs live under it */
  root: string
  /** Platform identifier, same value as process.platform */
  platform: string
  /** Runtime version */
  runtimeVersion: string
}

export interface OpenFilesOptions {
  title?: string
  /** Standard Electron filters, e.g. [{ name: 'ebooks', extensions: ['epub', 'mobi'] }] */
  filters?: { name: string; extensions: string[] }[]
  multiple?: boolean
}

export interface SaveFileOptions {
  title?: string
  defaultPath?: string
  filters?: { name: string; extensions: string[] }[]
}

export interface TrayState {
  /** Hover tooltip text */
  tooltip: string
  /**
   * Badge text, e.g. "3/5".
   * With only a badge, the runtime updates the tooltip text and leaves the icon default —
   * Windows tray icons are bitmaps and the main process cannot draw glyphs.
   * To get an icon that really shows the number, the app generates a dataURL with
   * shell/renderTrayIcon() and passes it along.
   */
  badge?: string
  /** 16x16 icon as a PNG dataURL, generated on the renderer side and passed in */
  iconDataUrl?: string
  /** Bring the window to the foreground when the tray icon is clicked */
  focusOnClick?: boolean
}

export interface NotifyOptions {
  title: string
  body: string
  silent?: boolean
}

/** Theme snapshot: mode is the choice the user made, resolved is the light/dark actually in effect */
export interface ThemeSnapshot {
  mode: 'light' | 'dark' | 'system'
  resolved: 'light' | 'dark'
}

/** Event channels from the runtime to the renderer: delivered only to the owning window, no global broadcast */
export type ShellEvent =
  | { kind: 'tray:click' }
  | { kind: 'window:maximized'; value: boolean }
  | { kind: 'backend:event'; method: string; payload?: unknown }
  /**
   * The app's own backend process is gone (crashed, or reaped by the runtime).
   * In-flight backend:invoke calls each get the rejection line; but event-style calls
   * (submit, then progress arrives over backend:event) have no reply to wait for — this
   * event is the signal that lets them fail in place.
   */
  | { kind: 'backend:exited' }

export type ShellEventListener = (event: ShellEvent) => void

/**
 * The file the browser hands over in a drag-drop/pick event — the contract only knows the
 * fields needed to resolve a path.
 *
 * The real object is a DOM `File` (wider than this shape); the contract layer does not
 * import the whole DOM type tree, for the same reason it does not import Electron.
 */
export interface DroppedFile {
  readonly name: string
  readonly size: number
}

/**
 * The surface an app sees (`window.airship`).
 *
 * **No app parameter**: identity is injected by that window's preload from the launch
 * arguments, and the main process confirms ownership by looking up event.sender. An app
 * never sees the act of "passing an id", so it cannot impersonate another app.
 *
 * The wire format (preload ↔ main process) still carries the id — that is an
 * implementation detail and stays out of the contract.
 */
export interface AirshipBridge {
  /**
   * Where this app lives on disk: data / cache / home directories, platform, runtime version.
   * Typical use: hand a real path to the bundled backend, or branch on the platform.
   */
  paths(): Promise<AppPaths>

  /** Read this app's theme record. Each app keeps its own, in its own settings file */
  theme(): Promise<ThemeSnapshot>
  /**
   * Change this app's theme record and apply it immediately. When mode is 'system', the
   * renderer computes the effective light/dark with matchMedia and passes it in — the
   * main process has no matchMedia and should not guess.
   * This is part of the window's appearance (same family as minimize/close), so it does
   * not go through the app's settings surface.
   */
  setTheme(mode: ThemeSnapshot['mode'], resolvedHint?: 'light' | 'dark'): Promise<ThemeSnapshot>

  /**
   * This app's persistent key-value settings, one namespace per app.
   * Typical use: user preferences that survive restarts — font size, last opened shelf, etc.
   */
  settings: {
    get<T>(key: string, fallback: T): Promise<T>
    set<T>(key: string, value: T): Promise<void>
    /** Fetch everything at once to avoid a round trip per key */
    dump(): Promise<Record<string, unknown>>
  }

  /**
   * Native pickers — the only way to learn a path the user consciously chose.
   * All resolve to absolute paths (or `null` on cancel); the app is free to do with them
   * whatever its backend can, but nothing here grants read/write access by itself.
   */
  dialog: {
    /** e.g. "open a book": pick one or more files to work on */
    openFiles(options?: OpenFilesOptions): Promise<string[] | null>
    /** e.g. "pick a library / output folder": a whole directory */
    openDirectory(options?: { title?: string }): Promise<string | null>
    /** e.g. "export / save as": where to write a product */
    saveFile(options?: SaveFileOptions): Promise<string | null>
  }

  /**
   * The one file-related call left on the bridge, and it is not a file surface: it only
   * asks a DOM `File` object what its machine path is.
   *
   * The three `dialog` methods above get a path by asking the user through a native
   * picker. This one covers the other way a file arrives — a drag-drop or a plain
   * `<input type=file>` — where the browser hands over a `File` and deliberately hides
   * where it came from.
   *
   * The whole thing stays in the renderer: preload computes it in place with Electron's
   * `webUtils.getPathForFile`, no bridge crossing — it only reads the name of an object
   * the browser already gave you. It grants nothing and passes no gate. The app owns what
   * it does with that path; byte access to files outside its own data directory is the
   * bundled backend's job (Node side).
   */
  files: {
    pathFor(file: DroppedFile): string
  }

  /**
   * The app's bundled backend program (`backend.js` at the package root; the runtime
   * starts a separate process for it). The entry is in the package, so it exists — a
   * convention, not a permission. invoke is one request/reply; events the backend pushes
   * on its own arrive through on() as `backend:event`.
   * invoke starts the backend first if it is not running; a crash does not affect the
   * window, and the next invoke starts a fresh process.
   * When the package has no `backend.js`, invoke refuses and states this convention.
   */
  backend: {
    invoke<T>(method: string, payload?: unknown): Promise<T>
  }

  /**
   * The system-tray icon for this app: set shows/updates it, clear removes it.
   * Typical use: a background task keeps running with the window closed — badge the
   * progress there, and click brings the window back (arrives as `tray:click` on on()).
   */
  tray: {
    set(state: TrayState): Promise<void>
    clear(): Promise<void>
  }

  /** A desktop notification, e.g. "conversion finished" when the window is not in front */
  notify: { show(options: NotifyOptions): Promise<void> }

  /**
   * Writes to the runtime log under the airship home, tagged with this app — the place to
   * look when a packaged app misbehaves. Typical use: record a failure the UI also shows.
   */
  log: {
    info(message: string, detail?: unknown): Promise<void>
    warn(message: string, detail?: unknown): Promise<void>
    error(message: string, detail?: unknown): Promise<void>
  }

  /**
   * Window controls, applied to this app's own window.
   * Typical use: the SDK host draws the titlebar and wires these to its buttons.
   */
  window: {
    minimize(): Promise<void>
    /** Maximize / restore — the pair for a titlebar's middle button */
    toggleMaximize(): Promise<void>
    close(): Promise<void>
    /** Read the current state, e.g. to pick the right titlebar icon; changes arrive as `window:maximized` on on() */
    isMaximized(): Promise<boolean>
    /**
     * Hand "what is being read" to the middle of the titlebar (`null` retracts it).
     * The book title is app content, not the window name: the taskbar side reads
     * "airship-reader · title", the titlebar's middle segment reads the title alone.
     */
    setTitle(title: string | null): Promise<void>
  }

  /** Subscribe to runtime events (only those belonging to this window); returns the unsubscribe function */
  on(listener: ShellEventListener): () => void
}

/**
 * The API an app receives: the contract plus its own id.
 *
 * It lives in the contract layer rather than the runtime's UI layer because shared
 * packages need it too — shared packages sit lower in the dependency graph, and depending
 * back on runtime UI code would break the rule this project set for itself.
 * The id is used only for display and logging; it takes part in no permission decision
 * (identity lives in preload and event.sender).
 */
export type AppApi = AirshipBridge & { id: AppId }

declare global {
  interface Window {
    airship: AirshipBridge
  }
}
