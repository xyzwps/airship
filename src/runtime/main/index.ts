import { app, dialog } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { platformIdOf, platformIssue } from '@fluyt/contract'
import { readAppManifest, resolveMainEntry, syncLinuxIcon, syncTaskbarIcon } from './app'
import { appDataDir } from './paths'
import { recordRuntimeVersion } from './runtimeInfo'
import { applyTaskbarIdentity } from './taskbar'

/**
 * The Fluyt Runtime main process (0.5 model).
 *
 * The runtime is a shared Electron install plus a thin launcher. An app is an installed
 * standard Electron app directory: the runtime only
 *   1. reads and validates the app-root `fluyt.json` and the platform gate,
 *   2. sets the app name and points `userData` at `~/.fluyt/data/<id>`,
 *   3. flattens an optional `icon.ico` into `~/.fluyt/icons/<id>.ico`,
 *   4. hooks per-window taskbar identity (and an optional --shot capture),
 *   5. loads the app's own main process entry from the app directory.
 *
 * There is no archive, no extraction, no bridge, no host DOM, no preload, no theme/i18n
 * layer — the app is a plain Electron app with its own main/preload/renderer and its own
 * window chrome. One app per launch, one process tree per app.
 */

const RUNTIME_NAME = process.platform === 'win32' ? 'Fluyt Runtime.exe' : 'fluyt-runtime'

const USAGE = `Fluyt Runtime: run one fluyt app

  ${RUNTIME_NAME} <app-dir>

Install the runtime once; each app is installed by Fluyt Shop and opened by its launcher.`

function parseArgv(
  argv: readonly string[],
  packaged: boolean
): {
  appDir: string | null
  shotPath: string | null
  appArgs: string[]
} {
  // In dev (`electron src/runtime <app-dir>`), argv[1] is the runtime directory segment, not an app arg
  const args = argv.slice(packaged ? 1 : 2)
  let appDir: string | null = null
  const appArgs: string[] = []
  let shotPath: string | null = null
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string
    if (a === '--shot') {
      const next = args[i + 1]
      if (next !== undefined) {
        shotPath = resolve(next)
        i += 1
      }
      continue
    }
    if (appDir === null) {
      if (!a.startsWith('-')) appDir = a
      continue
    }
    appArgs.push(a)
  }
  return { appDir, shotPath, appArgs }
}

function fatal(message: string): void {
  console.error(message)
  try {
    dialog.showErrorBox('fluyt', message)
  } catch {
    // dialog is unavailable in some headless environments; stderr already carries the reason
  }
  app.exit(1)
}

function installShotHook(shotPath: string): void {
  let done = false
  app.on('browser-window-created', (_event, window) => {
    const capture = async (): Promise<void> => {
      if (done) return
      done = true
      try {
        // give the first frame a moment to paint before the shutter
        await new Promise((r) => setTimeout(r, 1500))
        const image = await window.webContents.capturePage()
        mkdirSync(dirname(shotPath), { recursive: true })
        writeFileSync(shotPath, image.toPNG())
        console.log(`shot: ${shotPath}`)
      } catch (e) {
        console.error(`shot failed: ${e instanceof Error ? e.message : String(e)}`)
      }
      app.quit()
    }
    window.webContents.once('did-finish-load', () => void capture())
    window.webContents.once('did-fail-load', () => void capture())
  })
}

async function boot(): Promise<void> {
  const { appDir: appDirArg, shotPath, appArgs } = parseArgv(process.argv, app.isPackaged)
  if (appDirArg === null) {
    console.log(USAGE)
    app.exit(1)
    return
  }
  const appDir = resolve(process.cwd(), appDirArg)
  const runtimeDir = app.isPackaged ? null : process.argv[1] ? resolve(process.argv[1]) : null
  const { manifest } = readAppManifest(appDir)

  const current = platformIdOf(process.platform)
  const issue = platformIssue(manifest, current)
  if (issue) {
    fatal(issue)
    return
  }

  // Before ready: app identity and the per-app data directory (a standard app reads app.getPath('userData'))
  app.setName(manifest.name)
  recordRuntimeVersion(app.getVersion())
  const dataDir = appDataDir(manifest.id)
  mkdirSync(dataDir, { recursive: true })
  app.setPath('userData', dataDir)

  const iconPath = syncTaskbarIcon(appDir, manifest)
  if (process.platform === 'linux') syncLinuxIcon(appDir, manifest)

  const appPkgFile = join(appDir, 'package.json')
  if (!existsSync(appPkgFile)) {
    throw new Error('the app directory has no package.json: it is not a runnable Electron app')
  }
  let appPkg: unknown
  try {
    appPkg = JSON.parse(readFileSync(appPkgFile, 'utf8'))
  } catch (e) {
    throw new Error(`the app's package.json failed to parse: ${e instanceof Error ? e.message : String(e)}`)
  }
  const mainPath = resolveMainEntry(appDir, appPkg)

  // present standard app argv: [execPath, ...args that were meant for the app]
  process.argv = [process.argv[0] as string, ...appArgs]
  if (process.platform === 'win32') app.setAppUserModelId(`dev.xyzwp.fluyt.${manifest.id}`)
  if (process.platform === 'linux') {
    const setDesktopName = (app as unknown as { setDesktopName?: (name: string) => void }).setDesktopName
    if (typeof setDesktopName === 'function') setDesktopName.call(app, `fluyt-${manifest.id}.desktop`)
  }

  app.on('browser-window-created', (_event, window) => {
    applyTaskbarIdentity(window, { id: manifest.id, name: manifest.name, appDir, iconPath, runtimeDir })
  })
  if (shotPath) installShotHook(shotPath)

  await import(pathToFileURL(mainPath).href)
}

boot().catch((e) => {
  fatal(e instanceof Error ? e.message : String(e))
})
