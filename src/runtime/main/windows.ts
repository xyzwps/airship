import { BrowserWindow, app } from 'electron'
import { join } from 'node:path'
import { packageFor, unavailableReason } from './services/appRegistry'
import { platformIdOf, platformUnsupported, notRegistered } from '@airship/contract'
import { targetsFor, type WindowRef } from './services/routing'
import { WindowLedger, defaultSizeFor } from './services/windowLedger'
import { applyTaskbarIdentity, taskbarIdentityFor } from './services/taskbarIdentity'
import { log } from './services/logging'
import { backendHost } from './services/backendHost'
import { trayService } from './services/tray'
import type { ShellEvent } from '@airship/contract'

/**
 * Window management: one independent window per app; the runtime itself has no window.
 *
 * This is where the isolation boundary stops being a design and becomes enforced:
 *   1. every app window is an independent renderer process — one crash does not
 *      take the others down;
 *   2. the window's preload is injected with `--airship-app=<id>`, so the bridge
 *      identity the app sees is the runtime's, not the app's;
 *   3. the main process reverse-looks-up the owner from `event.sender`, and an id
 *      that does not match the owner is rejected — so app A can neither receive
 *      app B's events nor impersonate app B.
 *
 * "Which app has a live window right now" is pure logic in
 * services/windowLedger.ts; this file only wires it onto BrowserWindow.
 *
 * An app window loads **that package's own entry document**
 * (`airship://<id>/index.html`) — no app code lives in the runtime's output, and
 * between windows only the preload seam remains.
 */

export type Owner = string

const APP_SIZE = { width: 1100, height: 740 }

const appWindows = new Map<string, BrowserWindow>()

/** Owner ↔ webContents.id ledger; every main-process permission decision starts here */
const ledger = new WindowLedger()

function preloadPath(): string {
  return join(__dirname, '../preload/index.js')
}

function baseWebPreferences(owner: Owner): Electron.WebPreferences {
  /**
   * Every app window shares one tightened set of defaults: the same-origin
   * policy is never waived.
   *
   * Windows that declared `net` used to move to `webSecurity: false` (object-
   * storage responses carry no cross-origin grant, so a direct renderer call
   * needed the waiver; see the note on the deleted BR-011). With the whole `net`
   * family retired no window needs a waiver — an app that talks to external
   * services hands requests to its own backend process (Node side, outside the
   * reach of same-origin policy and CSP), and the window only holds in-package
   * things.
   */
  return {
    preload: preloadPath(),
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    spellcheck: false,
    additionalArguments: [`--airship-app=${owner}`]
  }
}

export function ownerOfContents(webContentsId: number): Owner | null {
  return ledger.ownerOf(webContentsId)
}

/** Current platform name; the manifest's platforms field is judged against it */
export function currentPlatform(): ReturnType<typeof platformIdOf> {
  return platformIdOf(process.platform)
}

/**
 * The app window loads the package's own entry document.
 *
 * dev and packaged differ in exactly one place: in dev the launcher (just in
 * this repo, the airship CLI for external projects) puts the entry document's
 * full URL in `AIRSHIP_DEV_URL` and the window loads it (the source copy, which
 * is what makes hot reload work); packaged runs load `airship://<id>/<entry>`
 * (the copy at the package root, served by `packageProtocol.ts`).
 * The runtime knows no project layout — assembling paths is the launcher's job.
 * The identity injected into preload is identical on both sides:
 * `--airship-app=<id>` has nothing to do with where the document comes from.
 */
function loadPackageEntry(window: BrowserWindow, entryUrl: string): void {
  void window.loadURL(process.env.AIRSHIP_DEV_URL ?? entryUrl)
}

function wireWindow(window: BrowserWindow, owner: Owner, title: string): void {
  // In the closed event window.webContents is already destroyed — touching it
  // throws "Object has been destroyed", so record the id first
  const contentsId = window.webContents.id
  ledger.open(owner, contentsId)
  window.setTitle(title)

  window.once('ready-to-show', () => window.show())
  window.on('maximize', () => sendTo(owner, { kind: 'window:maximized', value: true }))
  window.on('unmaximize', () => sendTo(owner, { kind: 'window:maximized', value: false }))
  window.on('closed', () => {
    ledger.close(contentsId)
    appWindows.delete(owner)
    // The app window is gone, so clean up what hangs under it: its backend
    // process, its tray entry. (Programs the backend spawned itself are not
    // this layer's business — on Windows terminate does not reach grandchildren;
    // that backend takes care of them.)
    backendHost.kill(owner)
    trayService.clear(owner)
  })

  // External links go to the system browser; file:// and custom protocols never open new windows
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void import('electron').then(({ shell }) => shell.openExternal(url))
    return { action: 'deny' }
  })

  // Forward only tagged debug output, so the log does not drown
  window.webContents.on('console-message', (_e, _level, message) => {
    if (message.startsWith('[airship-dbg]')) log.info(String(owner), message)
  })

  /**
   * In shot mode record everything the renderer says: when loading stalls, that
   * is the only visible clue. A normal launch attaches none of these — renderer
   * console output should not flood the runtime's log.
   */
  if (process.env.AIRSHIP_SHOT === '1') {
    const tag = String(owner)
    window.webContents.on('console-message', (_e, level, message, line, source) => {
      log.warn(tag, `renderer console (level ${level}): ${message} @ ${source}:${line}`)
    })
    window.webContents.on('did-fail-load', (_e, code, description, validatedUrl, isMainFrame) => {
      log.error(tag, `load failed ${code} ${description}: ${validatedUrl} (main frame ${isMainFrame})`)
    })
  }
}

/** Open (or focus) the app's independent window */
export function openAppWindow(appId: string): BrowserWindow {
  const pkg = packageFor(appId)
  if (!pkg) throw new Error(notRegistered(appId))
  const meta = pkg.meta

  // An app whose manifest restricts it to other platforms gets no window on this machine
  const blocked = unavailableReason(appId, currentPlatform())
  if (blocked) throw new Error(platformUnsupported(meta.name, blocked))

  if (ledger.decision(appId) === 'focus') {
    const existing = appWindows.get(appId)
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
      return existing
    }
  }

  // Size comes from the manifest only (falling back to the runtime default); position is never remembered — the system places it each time
  const size = defaultSizeFor(meta, APP_SIZE)
  // The taskbar identity is computed before the window exists: the window's own icon and the shell's taskbar button use the same on-disk .ico
  const identity = taskbarIdentityFor(pkg)
  const window = new BrowserWindow({
    ...size,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#1b1d23',
    icon: identity.appIconPath ?? join(__dirname, '../../assets/icon.png'),
    webPreferences: baseWebPreferences(appId)
  })

  // Separate taskbar entry: pinnable and previewable on its own, it looks like a
  // standalone app. Identity is applied **per window** — `app.setAppUserModelId()`
  // is process-level, so with eight apps sharing one runtime process it yields a
  // single identity (this is exactly where TD-001 used to be falsely green: that
  // call was a no-op).
  applyTaskbarIdentity(window, identity)

  appWindows.set(appId, window)
  wireWindow(window, appId, meta.name)
  loadPackageEntry(window, pkg.entryUrl)
  // Packages whose root carries backend.js: spin the backend up as soon as the
  // window opens, to warm it. The judgment is the package shape, not a manifest
  // field — no entry, none; starting an idle process is the real waste.
  // Failure only goes to the log, no error dialog — the window's first error
  // should be read by the app's own UI.
  if (backendHost.hasBackend(appId)) {
    backendHost.ensure(appId).catch((err: unknown) => {
      log.error(appId, 'backend prewarm failed', { message: err instanceof Error ? err.message : String(err) })
    })
  }
  log.info(appId, 'app window opened')
  return window
}

/**
 * Bring this app's window to the front (used by tray clicks and by second-
 * instance forwarding). If the window is gone, open a new one — the ledger
 * still lists it while the strong reference is dead; that state should not lock
 * the user out.
 */
export function bringAppToFront(owner: Owner): void {
  const existing = appWindows.get(owner)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return
  }
  openAppWindow(owner)
}

export function openAppIds(): string[] {
  return ledger.openAppIds()
}

export function windowFor(owner: Owner): BrowserWindow | null {
  const w = appWindows.get(owner)
  return w && !w.isDestroyed() ? w : null
}

interface LiveWindow extends WindowRef {
  window: BrowserWindow
}

/** Currently live windows, each with its owner */
function liveWindows(): LiveWindow[] {
  const out: LiveWindow[] = []
  for (const [id, window] of appWindows) {
    if (!window.isDestroyed()) out.push({ contentsId: window.webContents.id, owner: id, window })
  }
  return out
}

/**
 * Send to the owning window. Routing goes through the pure function in
 * services/routing.ts — only then is the rule itself really tested, instead of
 * some code nobody calls. If the app is not open (no owning window) the event is
 * dropped, never broadcast.
 */
export function sendTo(owner: Owner, event: ShellEvent): void {
  const list = liveWindows()
  const targets = new Set(targetsFor(String(owner), list))
  for (const w of list) {
    if (targets.has(w.contentsId)) w.window.webContents.send('airship:event', event)
  }
}

export function closeAllWindows(): void {
  for (const window of appWindows.values()) if (!window.isDestroyed()) window.close()
}

export function allWindowCount(): number {
  return openAppIds().length
}

/** Per-window memory, for diagnostics and measured performance claims */
export function windowMetrics(): { label: string; workingSetKB: number }[] {
  const metrics = app.getAppMetrics()
  const out: { label: string; workingSetKB: number }[] = []

  const push = (label: string, pid: number): void => {
    const found = metrics.find((m) => m.pid === pid)
    if (found) out.push({ label, workingSetKB: found.memory.workingSetSize })
  }

  for (const [id, window] of appWindows) {
    if (!window.isDestroyed()) push(packageFor(id)?.meta.name ?? id, window.webContents.getOSProcessId())
  }
  return out
}

export function isRegistered(appId: string): boolean {
  return packageFor(appId) !== null
}