import { backendAbsent, needString } from '@airship/contract'
import type {
  AirshipBridge,
  AppApi,
  AppPaths,
  DroppedFile,
  NotifyOptions,
  ShellEvent,
  ShellEventListener,
  ThemeSnapshot,
  TrayState
} from '@airship/contract'

/**
 * The test stand-in for the runtime - the ground under app suites, holding the same rank as
 * FakeWslcCli in wslc-desktop.
 *
 * It installs `window.airship` as a small in-memory runtime, following the contract:
 *   - rejection wording **comes straight from bridge.ts in @airship/contract** (that interface and its
 *     wording share one file, which is the single source), so in an identity-mismatch scenario the
 *     sentence the user sees in a test is the very sentence in the real UI;
 *   - disk is not on the bridge: files and external programs belong to the backend process bundled with
 *     the package (Node side). This side keeps an in-memory volume as "the disk" (`vol` / `seed` /
 *     `text`); a suite wires it into the `backend` answers, and the app's render-side code then travels
 *     the same `api.backend.invoke` path as on a real machine;
 *   - the backend is answered by the `backend` stand-in, with every method and payload recorded for
 *     assertions, and pushes it initiates travel the real subscription channel through `ctl.event`.
 *
 * It is **not** a copy of the main process: the runtime's own rules (identity, routing) have suites that
 * run against the real modules (tests/runtime/*). This only gives an app a trustworthy runtime, so an
 * app's spec can pin "what the user can see".
 *
 * Paths are always forward-slashed fake paths (`/fake/.airship/...`, same shape as the real layout: home
 * = `~/.airship`), case-sensitive - the real runtime is case-insensitive on Windows, but every path in a
 * suite is written by that suite, so there is no ambiguity.
 */

const ROOT = '/fake/.airship'

type Content = string | Uint8Array

export interface TestOptions {
  id: string
  /** Preset files: fake path to content */
  files?: Record<string, Content>
  /** Preset directories */
  dirs?: string[]
  /** What the dialogs pick in turn, one at a time */
  picks?: Array<string[] | string | null>
  theme?: ThemeSnapshot
  /**
   * The fake backend's answers: a value per method (may be async). Without it, invoke shouts -
   * what is missing has to be loud, "no backend installed" must not be swallowed into "the backend
   * answered undefined".
   * ctl.event simulates the backend pushing on its own (backend:event reaches this window only, the
   * same channel as backendHost).
   * The fourth argument is the stand-in itself: when an app moves file verbs to its backend, a suite
   * uses this `vol` as the disk.
   */
  backend?: (method: string, payload: unknown, ctl: BackendCtl, test: TestAirship) => unknown | Promise<unknown>
  /**
   * Dropped-name to machine-path table, fed to files.pathFor:
   * in the real runtime the browser supplies that name in the drop event (webUtils.getPathForFile),
   * and a name missing from the table gives an empty string - same shape as "a File built in JS has no
   * counterpart on disk".
   */
  dropPaths?: Record<string, string>
}

/** The handle a suite uses to make the backend act on its own */
export interface BackendCtl {
  event(method: string, payload?: unknown): void
}

export class TestAirship implements AirshipBridge {
  readonly id: string

  /** In-memory volume: the suite's stand-in disk, which the app's render side reads and writes through the api.backend answers */
  readonly vol = new Map<string, Content>()
  readonly dirSet = new Set<string>()

  /** Ledgers for recording and asserting */
  readonly backendCalls: Array<{ method: string; payload: unknown }> = []
  readonly settingsLog: Array<['get' | 'set' | 'dump', string]> = []
  readonly notifications: NotifyOptions[] = []
  readonly logs: Array<{ level: 'info' | 'warn' | 'error'; message: string; detail?: unknown }> = []
  readonly windowCalls: string[] = []
  /** Titles the app handed to the middle of the title bar (null = withdrawn) */
  readonly windowTitles: Array<string | null> = []
  trayState: TrayState | null = null
  settingsStore: Record<string, unknown> = {}

  private readonly picks: Array<string[] | string | null>
  private readonly listeners = new Set<ShellEventListener>()
  private pickIndex = 0

  constructor(private readonly opts: TestOptions) {
    this.id = opts.id
    this.picks = [...(opts.picks ?? [])]
    for (const [p, c] of Object.entries(opts.files ?? {})) this.vol.set(p, c)
    for (const d of opts.dirs ?? []) this.dirSet.add(d)
    // an app's own directories exist by nature (the real runtime creates them at startup)
    for (const d of [this.dataDir, this.cacheDir]) this.dirSet.add(d)
  }

  /* ---------------- suite-side limbs ---------------- */

  get dataDir(): string {
    return `${ROOT}/data/${this.id}`
  }

  get cacheDir(): string {
    return `${ROOT}/data/${this.id}/cache`
  }

  /** Write straight into the volume, past every gate (for building a scenario) */
  seed(path: string, content: Content): void {
    this.vol.set(path, content)
  }

  text(path: string): string {
    const hit = this.vol.get(path)
    if (hit === undefined) throw new Error(`the fake volume has no ${path}`)
    return typeof hit === 'string' ? hit : Buffer.from(hit).toString('utf8')
  }

  /** Push an event to the app (backend pushes, tray click, window maximize...) */
  emit(event: ShellEvent): void {
    for (const fn of [...this.listeners]) fn(event)
  }

  private needString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) throw new Error(needString(label, value))
    return value
  }

  /** Fake path normalization: backslashes to forward ones, trailing slash removed */
  static norm(p: string): string {
    return p.replace(/\\/g, '/').replace(/\/+$/, '')
  }

  /** Parent directory of a fake path */
  static parentOf(p: string): string {
    const clean = TestAirship.norm(p)
    const i = clean.lastIndexOf('/')
    return i <= 0 ? '/' : clean.slice(0, i)
  }

  /** File name of a fake path */
  static baseOf(p: string): string {
    const clean = TestAirship.norm(p)
    return clean.slice(clean.lastIndexOf('/') + 1)
  }

  /* ---------------- contract implementation ---------------- */

  /**
   * `on` / `paths` / `theme` / `setTheme` are arrow fields rather than class methods on purpose:
   * `get api()` is `{ ...this }` - prototype methods are not carried by the spread, and what an app
   * loses when it subscribes through `api.on(...)` is exactly this channel.
   */
  readonly paths = async (): Promise<AppPaths> => ({
    data: this.dataDir,
    cache: this.cacheDir,
    root: ROOT,
    platform: 'win32',
    runtimeVersion: '0.0.0-test'
  })

  readonly theme = async (): Promise<ThemeSnapshot> => this.themeSnapshot()

  /**
   * Change this app's theme mode. Window chrome family, **not through the settings surface** -
   * same rules as theme:set in the main process: write the 'theme' / 'lastResolved' keys, no broadcast.
   */
  readonly setTheme = async (mode: ThemeSnapshot['mode'], resolvedHint?: 'light' | 'dark'): Promise<ThemeSnapshot> => {
    this.needString(mode, 'mode')
    if (!['light', 'dark', 'system'].includes(mode)) throw new Error(`unrecognized theme mode: ${mode}`)
    this.settingsStore['theme'] = { mode }
    const fallback = this.themeSnapshot().resolved
    const resolved =
      mode === 'system'
        ? resolvedHint === 'dark' || resolvedHint === 'light'
          ? resolvedHint
          : ((this.settingsStore['lastResolved'] as 'light' | 'dark' | undefined) ?? fallback)
        : mode
    this.settingsStore['lastResolved'] = resolved
    return { mode, resolved }
  }

  /** Same read as readThemeFor in the main process: the stored mode first, the preset only if absent */
  private themeSnapshot(): ThemeSnapshot {
    const stored = this.settingsStore['theme'] as { mode?: ThemeSnapshot['mode'] } | undefined
    const mode = stored?.mode ?? this.opts.theme?.mode ?? 'system'
    const resolved =
      mode === 'system'
        ? ((this.settingsStore['lastResolved'] as 'light' | 'dark' | undefined) ?? this.opts.theme?.resolved ?? 'dark')
        : mode
    return { mode, resolved }
  }

  readonly settings = {
    get: async <T,>(key: string, fallback: T): Promise<T> => {
      this.settingsLog.push(['get', key])
      const hit = this.settingsStore[key]
      return hit === undefined ? fallback : (hit as T)
    },
    set: async <T,>(key: string, value: T): Promise<void> => {
      this.needString(key, 'key')
      this.settingsLog.push(['set', key])
      if (value === undefined) delete this.settingsStore[key]
      else this.settingsStore[key] = value
    },
    dump: async (): Promise<Record<string, unknown>> => {
      this.settingsLog.push(['dump', '-'])
      return { ...this.settingsStore }
    }
  }

  readonly dialog = {
    openFiles: async (): Promise<string[] | null> => {
      const hit = this.nextPick()
      if (hit === null) return null
      return Array.isArray(hit) ? hit : [hit]
    },
    openDirectory: async (): Promise<string | null> => {
      const hit = this.nextPick()
      return Array.isArray(hit) ? (hit[0] ?? null) : hit
    },
    saveFile: async (): Promise<string | null> => {
      const hit = this.nextPick()
      return Array.isArray(hit) ? (hit[0] ?? null) : hit
    }
  }

  readonly files = {
    pathFor: (file: DroppedFile): string => this.opts.dropPaths?.[file.name] ?? ''
  }

  readonly backend = {
    invoke: async <T,>(method: string, payload?: unknown): Promise<T> => {
      const m = this.needString(method, 'method')
      // same test as on a real machine: whether there is a backend is about the package - no options.backend here means no backend.js in the package
      if (!this.opts.backend) throw new Error(backendAbsent(this.id))
      this.backendCalls.push({ method: m, payload })
      const ctl: BackendCtl = {
        event: (em, ep) => this.emit({ kind: 'backend:event', method: em, payload: ep })
      }
      return (await this.opts.backend(m, payload, ctl, this)) as T
    }
  }

  readonly tray = {
    set: async (state: TrayState): Promise<void> => {
      this.trayState = state
    },
    clear: async (): Promise<void> => {
      this.trayState = null
    }
  }

  readonly notify = {
    show: async (options: NotifyOptions): Promise<void> => {
      this.notifications.push(options)
    }
  }

  readonly log = {
    info: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'info', message, detail })
    },
    warn: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'warn', message, detail })
    },
    error: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'error', message, detail })
    }
  }

  readonly window = {
    minimize: async (): Promise<void> => {
      this.windowCalls.push('minimize')
    },
    toggleMaximize: async (): Promise<void> => {
      this.windowCalls.push('toggleMaximize')
    },
    close: async (): Promise<void> => {
      this.windowCalls.push('close')
    },
    isMaximized: async (): Promise<boolean> => false,
    setTitle: async (title: string | null): Promise<void> => {
      this.windowTitles.push(title)
    }
  }

  readonly on = (listener: ShellEventListener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Assembled into the AppApi an app actually receives */
  get api(): AppApi {
    return { ...this, id: this.id }
  }

  private nextPick(): string[] | string | null {
    const hit = this.picks[this.pickIndex++]
    return hit === undefined ? null : hit
  }
}
