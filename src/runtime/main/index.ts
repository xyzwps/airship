import { app, dialog } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PACKAGE_SUFFIX, platformIdOf, platformIssue } from '@airship/contract'
import { ensureExtracted, extractTaskbarIcon, readArchiveManifest, resolveMainEntry } from './archive'
import { appDataDir } from './paths'
import { applyTaskbarIdentity } from './taskbar'

/**
 * The Airship Runtime main process (0.5 model).
 *
 * The runtime is a shared Electron install plus a thin launcher. A package is a standard
 * Electron app: the runtime only
 *   1. validates the archive-root manifest and the platform gate,
 *   2. sets the app name and points `userData` at `~/.airship/data/<id>`,
 *   3. extracts the app directory to `~/.airship/apps/<id>/app` (reused until the archive changes),
 *   4. hooks per-window taskbar identity (and an optional --shot capture),
 *   5. loads the app's own main process entry from the extracted directory.
 *
 * There is no bridge, no host DOM, no preload, no theme/i18n layer — the app is a plain
 * Electron app with its own main/preload/renderer and its own window chrome. One package
 * per launch, one process tree per app.
 */

const USAGE = `Airship Runtime: run one airship package

  Airship Runtime.exe <app-id>.airship

Install the runtime once; each app is installed by its own installer and opened by its shortcut.`

function parseArgv(argv: readonly string[]): {
  archives: string[]
  shotPath: string | null
  appArgs: string[]
} {
  const args = argv.slice(1)
  const archives: string[] = []
  const appArgs: string[] = []
  let shotPath: string | null = null
  let seenArchive = false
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
    if (!a.startsWith('-') && a.toLowerCase().endsWith(PACKAGE_SUFFIX)) {
      archives.push(a)
      seenArchive = true
      continue
    }
    // `electron src/runtime <archive>` in dev: the leading runtime directory segment is not an app arg
    if (!seenArchive && !a.startsWith('-')) continue
    appArgs.push(a)
  }
  return { archives, shotPath, appArgs }
}

function fatal(message: string): void {
  console.error(message)
  try {
    dialog.showErrorBox('airship', message)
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
  const { archives, shotPath, appArgs } = parseArgv(process.argv)
  if (archives.length === 0) {
    console.log(USAGE)
    app.exit(1)
    return
  }
  if (archives.length > 1) {
    throw new Error(
      `one airship package per launch: got ${archives.length} (${archives.join(', ')}) — each package is its own Electron app and runs in its own process`
    )
  }
  const archivePath = resolve(process.cwd(), archives[0] as string)
  const loaded = readArchiveManifest(archivePath)
  const manifest = loaded.manifest

  const current = platformIdOf(process.platform)
  const issue = platformIssue(manifest, current)
  if (issue) {
    fatal(issue)
    return
  }

  // Before ready: app identity and the per-app data directory (a standard app reads app.getPath('userData'))
  app.setName(manifest.name)
  const dataDir = appDataDir(manifest.id)
  mkdirSync(dataDir, { recursive: true })
  app.setPath('userData', dataDir)

  const unpacked = ensureExtracted(archivePath, loaded)
  const iconPath = extractTaskbarIcon(loaded)

  const appPkgFile = join(unpacked, 'package.json')
  if (!existsSync(appPkgFile)) {
    throw new Error('the extracted app has no package.json: the package root is not a runnable Electron app')
  }
  let appPkg: unknown
  try {
    appPkg = JSON.parse(readFileSync(appPkgFile, 'utf8'))
  } catch (e) {
    throw new Error(`the app's package.json failed to parse: ${e instanceof Error ? e.message : String(e)}`)
  }
  const mainPath = resolveMainEntry(unpacked, appPkg)

  // present standard app argv: [execPath, ...args that were meant for the app]
  process.argv = [process.argv[0] as string, ...appArgs]
  if (process.platform === 'win32') app.setAppUserModelId(`dev.xyzwp.airship.${manifest.id}`)

  app.on('browser-window-created', (_event, window) => {
    applyTaskbarIdentity(window, { id: manifest.id, name: manifest.name, archivePath, iconPath })
  })
  if (shotPath) installShotHook(shotPath)

  await import(pathToFileURL(mainPath).href)
}

boot().catch((e) => {
  fatal(e instanceof Error ? e.message : String(e))
})
