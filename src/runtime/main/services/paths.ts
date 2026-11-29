import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type AppId } from '@airship/contract'

/**
 * Directory layout (all under `~/.airship` in the user's home; install targets
 * are pinned by PK-032/PK-035):
 *
 *   ~/.airship/
 *     runtime/                       the runtime's own drop target (pinned by the installer; no source of truth in code)
 *     apps/<appId>/                  an app's drop target (installer pins it: archive + icon.ico + uninstaller)
 *     data/<appId>/                  the app's private data — this level **is** the data directory, no nested data/
 *       settings.json                the app's private settings (including its own theme record)
 *       cache/                       deletable and rebuildable at any time (an app writing a same-named `cache` into its data dir gets swept with it)
 *       backend/backend.cjs          backend shadow copy (backendHost)
 *     logs/airship-YYYY-MM-DD.log
 *     icons/<id>.ico                 taskbar icon handed to the Windows shell (the on-disk copy of the package's icon.ico)
 *     profile/                       Electron's own browser profile (userData): Chromium cache and renderer storage
 *
 * The home directory can be swapped wholesale: in dev the CLI points
 * `AIRSHIP_HOME` at `.airship-dev/<id>` inside the project, and shot mode
 * (AIRSHIP_SHOT=1) moves to `~/.airship-shot` — neither harness nor development
 * should step on the daily one, nor share its browser profile (and its lock).
 *
 * **Each app's directory is computed from its id on demand, not a snapshot taken
 * at startup.** This one was earned the hard way: `build()` used to walk the
 * registry at that moment and cache an `apps` table, so an app dropped in later
 * — registry rescanned, this table not — hit
 * `Cannot read properties of undefined (reading 'data')` on its very first data
 * read: visible in the grid, openable, yet failing to read on launch. The layout
 * only depends on home and id; it never needed to know "which apps exist".
 * This also cut the paths → appRegistry → logging → paths cycle.
 */

interface AppDirs {
  data: string
  cache: string
  settings: string
}

let cached: { root: string; logs: string } | null = null

/** airship's home on this machine: wherever `AIRSHIP_HOME` points, else `~/.airship` (shot mode: `~/.airship-shot`) */
export function airshipHome(): string {
  const override = process.env.AIRSHIP_HOME
  if (override) return resolve(override)
  const shot = process.env.AIRSHIP_SHOT === '1'
  return join(app.getPath('home'), shot ? '.airship-shot' : '.airship')
}

/** Where Electron's own browser profile lives (the main process pins userData here at startup, see main/index.ts) */
export function profileDir(): string {
  return join(airshipHome(), 'profile')
}

function build() {
  const root = airshipHome()
  const logs = join(root, 'logs')
  mkdirSync(logs, { recursive: true })
  return { root, logs }
}

export function paths() {
  if (!cached) cached = build()
  return cached
}

/**
 * The root of this app's family: `~/.airship/data/<id>` — it **is** the app's
 * data directory, data files sit directly inside, with cache, settings.json and
 * backend as siblings.
 *
 * Unlike `dirsFor` below, **it does not create the directory**: uninstall asks
 * whether the family exists, not "let me use it" — asking via appDataDir would
 * create it on the way, turning "an app that never opened a window" into "an app
 * whose data was deleted", and the UI sentence would read wrong.
 */
export function appBaseDir(id: AppId): string {
  return join(paths().root, 'data', id)
}

/** This app's three paths; the data and cache directories are created if missing. So when the package was installed never affects whether it works */
function dirsFor(id: AppId): AppDirs {
  const data = appBaseDir(id)
  const cache = join(data, 'cache')
  mkdirSync(data, { recursive: true })
  mkdirSync(cache, { recursive: true })
  return { data, cache, settings: join(data, 'settings.json') }
}

export function appDataDir(id: AppId): string {
  return dirsFor(id).data
}

export function appCacheDir(id: AppId): string {
  return dirsFor(id).cache
}

export function appSettingsFile(id: AppId): string {
  return dirsFor(id).settings
}

export function logDir(): string {
  return paths().logs
}

/**
 * Where the shell (taskbar button) icon is written: `~/.airship/icons/<id>.ico`.
 *
 * Why a second copy on disk: the Windows shell reads icons only from filesystem
 * paths — not asar, not `airship://` — so the `icon.ico` at the package root
 * (PK-036, kept ready alongside the source image) must be flattened out by the
 * runtime. This is **an on-disk copy of the in-package file**, not app data:
 * reinstall or repack overwrites it from the package bytes; deleting it only
 * falls back to the runtime's own look.
 */
export function taskbarIconFile(id: AppId): string {
  const dir = join(paths().root, 'icons')
  mkdirSync(dir, { recursive: true })
  return join(dir, `${id}.ico`)
}
