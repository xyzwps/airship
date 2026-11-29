import { app, dialog, ipcMain, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerIpc } from './ipc'
import { profileDir } from './services/paths'
import { registerAirshipScheme, serveAirshipPackages } from './services/packageProtocol'
import { log } from './services/logging'
import { backendHost, setBackendEmitter } from './services/backendHost'
import { trayService } from './services/tray'
import { appsAvailableOn, registerPackage, type InstalledPackage } from './services/appRegistry'
import { archivesFromArgv } from './services/runArgs'
import { usageLine } from './messages'
import {
  currentPlatform,
  openAppWindow,
  ownerOfContents,
  sendTo,
  windowMetrics
} from './windows'

/**
 * The airship runtime main process.
 *
 * The runtime has no UI of its own: which packages run is decided by the
 * command line (`airship.exe <id>.airship`, several at once) — register one,
 * open one window. With no package path it reads the usage line and exits;
 * there is no "open an empty launcher and wait" path.
 *
 * Single instance: the second launch forwards its argv to the running one —
 * same id + same archive focuses, same id + different archive is rejected
 * (the wording lives in the contract layer), a new package opens its window.
 * Authorization happens at install time (the installer welcome page reads the
 * drop target and the backend, PK-033); running directly shows no dialog.
 *
 * Shot mode (AIRSHIP_SHOT=1 --shot): one capture per app window named in
 * argv, each waiting for the renderer to report ready before capturePage —
 * "it really ran and we saw it" is the delivery bar.
 */

// The app name is pinned to airship: Electron derives default paths and shell
// identity from package.json's name, which is now @airship/runtime. The drop
// target is pinned explicitly by the next statement; this name stays so logs,
// notifications and shell identity read correctly — it is part of user data,
// not the package name.
app.setName('airship')

const SHOT_MODE = process.env.AIRSHIP_SHOT === '1' && process.argv.includes('--shot')

/**
 * Electron's own browser profile gets its own directory: `~/.airship/profile`
 * (layout in paths.ts).
 *
 * The whole home directory comes from `airshipHome()` — in dev the CLI points
 * `AIRSHIP_HOME` at `.airship-dev/<id>` inside the project, and shot mode moves
 * to `~/.airship-shot`. Neither touches the daily one, and neither silently
 * exits (lock not acquired) or spams "Unable to move the cache" while someone
 * is using the app. A verification harness must not step on the user.
 */
app.setPath('userData', profileDir())

/** Package paths from the command line, possibly several; relative paths resolve against cwd (only hand-typed commands are relative; shortcuts pass absolute) */
const ARCHIVES = archivesFromArgv(process.argv, process.cwd())

/**
 * The `airship://` scheme attributes must be registered before app ready, so
 * this call stays at module top level. The handler is attached in `whenReady`
 * (Electron requires both protocol handling and window creation after ready).
 */
registerAirshipScheme()

/* ---------------- Run a package: open its window ---------------- */

/**
 * A window that fails to open (e.g. unsupported platform) is said out loud —
 * never a silently missing window. Returns whether a window really opened (or
 * focused). Authorization already happened at install time (PK-033); no
 * confirmation here.
 */
function runPackage(pkg: InstalledPackage): boolean {
  try {
    openAppWindow(pkg.meta.id)
    return true
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    log.error('runtime', 'window failed to open', { id: pkg.meta.id, message })
    dialog.showMessageBoxSync({ type: 'error', title: 'airship runtime', message })
    return false
  }
}

/* ---------------- Shot mode ---------------- */

interface Autotest {
  app: string
  path: string
}

async function runShotMode(): Promise<void> {
  const outDir = join(process.cwd(), 'shots')
  mkdirSync(outDir, { recursive: true })

  const readySenders = new Set<number>()
  ipcMain.on('shot:ready', (e) => readySenders.add(e.sender.id))

  const listenersReady = new Set<string>()
  const listenerWaiters: (() => void)[] = []
  const openedAt = new Map<string, number>()
  const mountMs = new Map<string, number>()
  const marks: { app: string; name: string; ms: number }[] = []

  ipcMain.on('shot:listener', (_e, appArg: unknown) => {
    const id = String(appArg)
    listenersReady.add(id)
    const start = openedAt.get(id)
    if (start) mountMs.set(id, Date.now() - start)
    for (const w of listenerWaiters.splice(0)) w()
  })

  ipcMain.on('shot:mark', (e, name: unknown) => {
    const owner = ownerOfContents(e.sender.id)
    if (!owner) return
    const start = openedAt.get(owner) ?? Date.now()
    marks.push({ app: owner, name: String(name), ms: Date.now() - start })
  })

  /** What the page shows right now — the only visible clue when loading fails */
  const pagePeek = async (sender: WebContents): Promise<string> => {
    const probe = 'document.body ? document.body.innerText.slice(0, 200) : ""'
    try {
      return JSON.stringify(await sender.executeJavaScript(probe))
    } catch (e) {
      return `unreadable (${e instanceof Error ? e.message : String(e)})`
    }
  }

  const waitReady = async (sender: WebContents, label: string): Promise<void> => {
    // Bounded wait: when it never loads, say so and name the URL it was waiting
    // on — spinning silently turns one failure into an unreadable hang
    const deadline = Date.now() + 30_000
    while (!readySenders.has(sender.id)) {
      if (Date.now() > deadline) {
        throw new Error(
          `${label} never reported ready within 30 seconds. Current URL: ${sender.getURL()}; page text starts with: ${await pagePeek(sender)}`
        )
      }
      await sleep(50)
    }
  }
  const waitListener = async (appId: string): Promise<void> => {
    while (!listenersReady.has(appId)) {
      await new Promise<void>((resolve) => listenerWaiters.push(resolve))
    }
  }

  let autotest: Autotest | null = null
  const rawAutotest = process.env.AIRSHIP_AUTOTEST
  if (rawAutotest) {
    try {
      autotest = JSON.parse(rawAutotest) as Autotest
    } catch {
      console.warn('[shot] AIRSHIP_AUTOTEST is not valid JSON, ignored')
    }
  }

  const metrics: { label: string; workingSetKB: number }[] = []

  for (const meta of appsAvailableOn(currentPlatform())) {
    openedAt.set(meta.id, Date.now())
    const window = openAppWindow(meta.id)
    const isAutotestTarget = autotest !== null && autotest.app === meta.id

    // Ready signal: this window's app component chunk has resolved.
    // Do not wait on "autotest listener registered" — ordinary apps have no
    // such hook at all, and the wait would never end.
    await waitReady(window.webContents, meta.id)

    if (isAutotestTarget && autotest) {
      // The autotest import pushes events into the app, so wait for its listener
      await waitListener(meta.id)
      window.webContents.send('shot:autotest', autotest)
      // Import + parse + first render is far slower than an empty UI; give it room
      await sleep(9000)
    } else {
      // 3 seconds: wsld's first screen waits on a real `wslc list` (cold start
      // measured at 2.5s, 0.1s warm); at 1.5s the shot is always the empty
      // "not refreshed yet" shell
      await sleep(3000)
    }

    const suffix = isAutotestTarget ? '-autotest' : ''
    await capture(window.webContents, join(outDir, `${meta.id}${suffix}.png`))
    // Sample while the window is still open — after it closes the number is gone
    for (const m of windowMetrics()) {
      if (!metrics.some((x) => x.label === m.label)) metrics.push(m)
    }

    // Close it so the next app's memory does not include the previous one
    window.close()
    await sleep(300)
  }

  // Per-window memory and timings go to stdout: performance judgment wants numbers, not feelings
  console.log('[metrics]', JSON.stringify(metrics))
  console.log(
    '[perf]',
    JSON.stringify({
      mountMs: Object.fromEntries(mountMs),
      marks
    })
  )
  app.quit()
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function capture(sender: WebContents, file: string): Promise<void> {
  const image = await sender.capturePage()
  writeFileSync(file, image.toPNG())
  const size = image.getSize()
  console.log(`[shot] ${file}  ${size.width}x${size.height}`)
}

/* ---------------- Normal startup ---------------- */

// Single instance: the second launch forwards the package paths to the running
// one. Not getting the lock is not an error — Electron hands argv to the first
// instance's second-instance automatically.
// **Grab the lock before whenReady, and when it fails, whenReady must not run a
// single step**: otherwise the second instance also finishes startup, opens a
// duplicate window, then exits (caught on a real machine: two dagogo windows,
// one per launch). Shot mode moves the whole home to `~/.airship-shot` and does
// not take this lock.
const GOT_LOCK = SHOT_MODE || app.requestSingleInstanceLock()
if (!GOT_LOCK) {
  console.error('[airship] An airship runtime is already running; this run forwards its package paths to it.')
  app.quit()
} else if (!SHOT_MODE) {
  app.on('second-instance', (_event, argv, cwd) => {
    // Relative paths in the forwarded argv resolve against **the second
    // instance's cwd**, not the first one's
    const incoming = archivesFromArgv(argv, cwd)
    if (incoming.length === 0) {
      dialog.showMessageBoxSync({ type: 'info', title: 'airship runtime', message: usageLine() })
      return
    }
    for (const archive of incoming) {
      try {
        // Same id + same archive: registerPackage returns the table's existing
        // entry, openAppWindow focuses
        runPackage(registerPackage(archive))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.error('runtime', 'forwarded package failed to run', { archive, message })
        dialog.showMessageBoxSync({ type: 'error', title: 'airship runtime', message })
      }
    }
  })
}

app.whenReady().then(() => {
  if (!GOT_LOCK) return
  app.setAppUserModelId('dev.xyzwp.airship')
  // The package's document surface: airship://<id>/… reads only that one package (handler attached after ready)
  serveAirshipPackages()

  registerIpc({ shotMode: SHOT_MODE })

  // Events pushed by a backend program go back only to its owning window — no global broadcast
  setBackendEmitter((owner, event) => sendTo(owner, event))

  // No package path given: read the usage line, open no UI at all
  if (ARCHIVES.length === 0) {
    dialog.showMessageBoxSync({ type: 'info', title: 'airship runtime', message: usageLine() })
    app.exit(1)
    return
  }

  // Registration precedes the first log line: which packages ran and which one
  // failed the check must be readable in the log. A rejected package exits
  // loudly, never a silently missing window.
  const packages: InstalledPackage[] = []
  for (const archive of ARCHIVES) {
    try {
      packages.push(registerPackage(archive))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[airship] ${message}`)
      dialog.showMessageBoxSync({ type: 'error', title: 'airship runtime', message })
      app.exit(1)
      return
    }
  }

  log.info('runtime', 'startup', {
    version: app.getVersion(),
    shotMode: SHOT_MODE,
    platform: process.platform,
    userData: app.getPath('userData'),
    runningPackages: packages.map((p) => p.meta.id)
  })

  if (SHOT_MODE) {
    // If the shot harness itself fails it must exit loudly: hanging here is ten
    // times harder to diagnose than an error
    void runShotMode().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      log.error('runtime', 'shot mode failed', { message })
      console.error(`[shot] failed: ${message}`)
      app.exit(1)
    })
    return
  }

  let opened = 0
  for (const pkg of packages) {
    if (runPackage(pkg)) opened++
  }
  // Not one window opened (every attempt failed): no reason to keep the process
  if (opened === 0) app.quit()
})

app.on('window-all-closed', () => {
  // Shot mode opens a window, takes the shot, closes it, then moves to the next;
  // its lifecycle is runShotMode's own (app.quit at the end). Quitting from here
  // too would stop after the first window and never shoot the rest — a regression
  // caught after the launcher retired: the launcher window used to stay open, so
  // window-all-closed never fired mid-shot.
  if (SHOT_MODE) return
  backendHost.killAll()
  trayService.clearForShutdown()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  backendHost.killAll()
  trayService.clearForShutdown()
})

process.on('uncaughtException', (err) => {
  log.error('runtime', 'uncaught exception in main process', { error: String(err), stack: err.stack })
})

process.on('unhandledRejection', (reason) => {
  log.error('runtime', 'unhandled promise rejection', { reason: String(reason) })
})