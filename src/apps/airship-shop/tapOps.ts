import { execFile } from 'node:child_process'
import { access, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  MANIFEST_NAME,
  TAP_APPS_FILE,
  TAP_RUNTIME_FILE,
  manifestProblems,
  tapAppsProblems,
  tapRuntimeProblems,
  type PackageManifest,
  type TapAppEntry,
  type TapRuntimeEntry
} from '@airship/contract'

/**
 * Shop tap + inventory reads: pull the tap (a git repo) into a local clone, read
 * `apps.json` / `runtime.json` / `icons/`, and scan the installed tree + runtime marker.
 */

export interface BackendEnv {
  cacheDir: string
  home: string
  /** Ask the main process to start a PowerShell helper script with a JSON spec; it must outlive the app */
  spawnDetached: (scriptFile: string, specFile: string) => Promise<void>
}

export interface InstalledApp {
  id: string
  name: string
  version: string
}

export interface Inventory {
  apps: InstalledApp[]
  runtimeVersion: string | null
}

export interface TapData {
  apps: TapAppEntry[]
  runtime: TapRuntimeEntry | null
  icons: Record<string, string>
  warnings: string[]
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const MAX_ICON_BYTES = 1024 * 1024

function runGit(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        timeout: 60_000,
        windowsHide: true,
        // never hang on a credential / host-key prompt: fail and report instead
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' }
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout)
          return
        }
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(new Error('git is not installed or not on PATH'))
          return
        }
        const detail = `${stderr ?? ''}${stdout ?? ''}`.trim() || err.message
        reject(new Error(detail))
      }
    )
  })
}

/** Clone the tap on first use, shallow-fetch it afterwards; a failed refresh keeps the last copy */
async function syncTap(source: string, cacheDir: string): Promise<{ dir: string; warning: string | null }> {
  const dir = join(cacheDir, 'tap')
  if (!(await exists(join(dir, '.git')))) {
    const tmp = join(cacheDir, `tap.tmp-${process.pid}-${Date.now()}`)
    await mkdir(cacheDir, { recursive: true })
    try {
      await runGit(['clone', '--depth', '1', '--quiet', '--', source, tmp])
      await rm(dir, { recursive: true, force: true })
      await rename(tmp, dir)
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
      throw e
    }
    return { dir, warning: null }
  }
  try {
    await runGit(['-C', dir, 'remote', 'set-url', 'origin', source])
    await runGit(['-C', dir, 'fetch', '--depth', '1', '--quiet', 'origin', 'HEAD'])
    await runGit(['-C', dir, 'reset', '--hard', '--quiet', 'FETCH_HEAD'])
    await runGit(['-C', dir, 'clean', '-fd', '--quiet'])
    return { dir, warning: null }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    return { dir, warning: `Could not refresh the tap (${reason}); showing the last local copy.` }
  }
}

async function readTapJson(file: string, label: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`${label} is missing from the tap`)
    throw e
  }
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`${label} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export async function loadTap(sourceRaw: unknown, env: BackendEnv): Promise<TapData> {
  const source = typeof sourceRaw === 'string' ? sourceRaw.trim() : ''
  if (source === '') throw new Error('the tap source is empty: set a git repository address')

  const { dir, warning } = await syncTap(source, env.cacheDir)
  const warnings: string[] = []
  if (warning !== null) warnings.push(warning)

  const appsRaw = await readTapJson(join(dir, TAP_APPS_FILE), TAP_APPS_FILE)
  const appProblems = tapAppsProblems(appsRaw)
  if (appProblems.length > 0) throw new Error(`${TAP_APPS_FILE} in the tap is invalid:\n${appProblems.join('\n')}`)
  const apps = appsRaw as TapAppEntry[]

  let runtime: TapRuntimeEntry | null = null
  if (await exists(join(dir, TAP_RUNTIME_FILE))) {
    const runtimeRaw = await readTapJson(join(dir, TAP_RUNTIME_FILE), TAP_RUNTIME_FILE)
    const runtimeProblems = tapRuntimeProblems(runtimeRaw)
    if (runtimeProblems.length > 0) {
      throw new Error(`${TAP_RUNTIME_FILE} in the tap is invalid:\n${runtimeProblems.join('\n')}`)
    }
    runtime = runtimeRaw as TapRuntimeEntry
  }

  const icons: Record<string, string> = {}
  for (const app of apps) {
    if (!app.icon) continue
    try {
      const bytes = await readFile(join(dir, app.icon))
      if (bytes.byteLength <= MAX_ICON_BYTES) {
        icons[app.id] = `data:image/x-icon;base64,${bytes.toString('base64')}`
      }
    } catch {
      // icon missing or unreadable: the row falls back to a letter
    }
  }

  return { apps, runtime, icons, warnings }
}

export async function readInstalledRuntimeVersion(env: BackendEnv): Promise<string | null> {
  try {
    const parsed = JSON.parse(await readFile(join(env.home, 'runtime.json'), 'utf8')) as { version?: unknown }
    if (typeof parsed.version === 'string' && parsed.version.trim() !== '') return parsed.version
  } catch {
    // marker absent: runtime not detected
  }
  return null
}

export async function listInstalled(env: BackendEnv): Promise<Inventory> {
  const appsDir = join(env.home, 'apps')
  const apps: InstalledApp[] = []
  let entries: Awaited<ReturnType<typeof readdir>> = []
  try {
    entries = await readdir(appsDir, { withFileTypes: true })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    let manifest: unknown
    try {
      manifest = JSON.parse(await readFile(join(appsDir, entry.name, MANIFEST_NAME), 'utf8'))
    } catch {
      continue
    }
    if (manifestProblems(manifest).length > 0) continue
    const m = manifest as PackageManifest
    if (m.id !== entry.name) continue
    apps.push({ id: m.id, name: m.name, version: m.version })
  }
  apps.sort((a, b) => a.name.localeCompare(b.name))
  return { apps, runtimeVersion: await readInstalledRuntimeVersion(env) }
}
