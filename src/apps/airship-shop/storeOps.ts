import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import {
  APP_ID_PATTERN,
  MANIFEST_NAME,
  badAppId,
  compareVersions,
  manifestProblems,
  platformIdOf,
  tapEntryMatchProblems,
  type PackageManifest,
  type TapAppEntry
} from '@airship/contract'
import { downloadVerified, extractZip } from './download'
import { loadTap, readInstalledRuntimeVersion, type BackendEnv } from './tapOps'
import {
  installShellIntegration,
  removeShellIntegration,
  requireWindows,
  spawnRuntimeUpgradeHelper,
  spawnSelfSwapHelper
} from './windowsOps'

export interface InstallResult {
  id: string
  name: string
  version: string
  /** True when the shop itself was updated and the app is about to restart */
  restarting: boolean
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function requireId(raw: unknown): string {
  if (typeof raw !== 'string' || !APP_ID_PATTERN.test(raw)) {
    throw new Error(badAppId(typeof raw === 'string' ? raw : String(raw)))
  }
  return raw
}

/** The downloaded app directory must be a runnable app matching its tap entry */
async function validateStagedApp(appDir: string, entry: TapAppEntry): Promise<PackageManifest> {
  let manifestRaw: unknown
  try {
    manifestRaw = JSON.parse(await readFile(join(appDir, MANIFEST_NAME), 'utf8'))
  } catch (e) {
    throw new Error(`the downloaded package has no readable ${MANIFEST_NAME}: ${errorText(e)}`)
  }
  const problems = manifestProblems(manifestRaw)
  if (problems.length > 0) {
    throw new Error(`the downloaded app manifest is invalid:\n${problems.join('\n')}`)
  }
  const manifest = manifestRaw as PackageManifest
  const mismatches = tapEntryMatchProblems(manifest, entry)
  if (mismatches.length > 0) {
    throw new Error(`the downloaded app does not match the tap entry:\n${mismatches.join('\n')}`)
  }

  let pkg: unknown
  try {
    pkg = JSON.parse(await readFile(join(appDir, 'package.json'), 'utf8'))
  } catch {
    throw new Error('the downloaded app has no readable package.json')
  }
  const mainRaw = (pkg as { main?: unknown } | null)?.main
  const mainRel = typeof mainRaw === 'string' && mainRaw.trim() !== '' ? mainRaw : 'index.js'
  const root = resolve(appDir)
  const mainPath = resolve(root, mainRel)
  if (!mainPath.startsWith(root + sep)) {
    throw new Error('the app main entry escapes the app directory')
  }
  if (!existsSync(mainPath)) {
    throw new Error(`the app main entry is missing: ${mainRel}`)
  }
  return manifest
}

export async function installApp(sourceRaw: unknown, idRaw: unknown, env: BackendEnv): Promise<InstallResult> {
  requireWindows()
  const id = requireId(idRaw)
  const tap = await loadTap(sourceRaw, env)
  const entry = tap.apps.find((a) => a.id === id)
  if (!entry) throw new Error(`app "${id}" is not in the tap`)

  const current = platformIdOf(process.platform)
  if (entry.platforms !== undefined && entry.platforms.length > 0 && !entry.platforms.includes(current)) {
    throw new Error(`${entry.name} is not available for ${current}`)
  }

  const stagingRoot = join(env.home, 'staging')
  const work = join(stagingRoot, `${id}-${Date.now()}-${process.pid}`)
  await mkdir(work, { recursive: true })
  try {
    const zipFile = join(work, `${id}.zip`)
    await downloadVerified(entry.url, { sha256: entry.sha256, size: entry.size }, zipFile)
    const staged = join(work, 'app')
    await extractZip(zipFile, staged)
    await rm(zipFile, { force: true })
    const manifest = await validateStagedApp(staged, entry)

    if (id === 'airship-shop') {
      return await scheduleSelfSwap(env, staged, manifest)
    }

    const appsDir = join(env.home, 'apps')
    await mkdir(appsDir, { recursive: true })
    const target = join(appsDir, id)
    const old = join(appsDir, `.${id}.old-${Date.now()}`)
    if (existsSync(target)) {
      try {
        await rename(target, old)
      } catch (e) {
        throw new Error(`could not replace ${target}: close ${manifest.name} and try again (${errorText(e)})`)
      }
    }
    try {
      await rename(staged, target)
    } catch (e) {
      if (existsSync(old)) await rename(old, target).catch(() => undefined)
      throw new Error(`could not install ${target}: ${errorText(e)}`)
    }
    if (existsSync(old)) {
      await rm(old, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined)
    }

    await installShellIntegration(env, {
      id,
      name: manifest.name,
      version: manifest.version,
      appDir: target
    })
    return { id, name: manifest.name, version: manifest.version, restarting: false }
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined)
  }
}

async function scheduleSelfSwap(env: BackendEnv, staged: string, manifest: PackageManifest): Promise<InstallResult> {
  const target = join(env.home, 'apps', 'airship-shop')
  // backend.js sits at the root of its own app directory (staged install dir or dev dist/)
  const selfDir = resolve(__dirname)
  if (resolve(target) !== selfDir) {
    throw new Error('Airship Shop can update itself only when launched from its installed app directory')
  }
  const ready = join(env.home, 'staging', `airship-shop-ready-${Date.now()}`)
  await mkdir(join(env.home, 'staging'), { recursive: true })
  await rename(staged, ready)
  await spawnSelfSwapHelper(env, {
    target,
    staged: ready,
    runtimeExe: join(env.home, 'runtime', 'Airship Runtime.exe'),
    restartDir: target
  })
  return { id: manifest.id, name: manifest.name, version: manifest.version, restarting: true }
}

export async function uninstallApp(idRaw: unknown, env: BackendEnv): Promise<{ id: string }> {
  requireWindows()
  const id = requireId(idRaw)
  if (id === 'airship-shop') throw new Error('Airship Shop cannot uninstall itself')
  const dir = join(env.home, 'apps', id)
  if (!existsSync(join(dir, MANIFEST_NAME))) throw new Error(`${id} is not installed`)

  let name = id
  try {
    const raw: unknown = JSON.parse(await readFile(join(dir, MANIFEST_NAME), 'utf8'))
    if (manifestProblems(raw).length === 0) name = (raw as PackageManifest).name
  } catch {
    // unreadable manifest: fall back to the id for shortcut naming
  }

  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  } catch (e) {
    throw new Error(`could not remove ${dir}: close ${name} and try again (${errorText(e)})`)
  }
  await removeShellIntegration(env, { id, name })
  await rm(join(env.home, 'icons', `${id}.ico`), { force: true }).catch(() => undefined)
  return { id }
}

export async function launchApp(idRaw: unknown, env: BackendEnv): Promise<void> {
  requireWindows()
  const id = requireId(idRaw)
  const dir = join(env.home, 'apps', id)
  if (!existsSync(join(dir, MANIFEST_NAME))) throw new Error(`${id} is not installed`)
  const runtimeExe = join(env.home, 'runtime', 'Airship Runtime.exe')
  if (!existsSync(runtimeExe)) {
    throw new Error(`Airship Runtime is not installed at ${join(env.home, 'runtime')}`)
  }
  const child = spawn(runtimeExe, [dir], { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
}

export async function upgradeRuntime(sourceRaw: unknown, env: BackendEnv): Promise<{ version: string }> {
  requireWindows()
  const runtimeExe = join(env.home, 'runtime', 'Airship Runtime.exe')
  if (!existsSync(runtimeExe)) {
    throw new Error(`Airship Runtime is not installed at ${join(env.home, 'runtime')}`)
  }
  const tap = await loadTap(sourceRaw, env)
  const entry = tap.runtime
  if (!entry || !entry.version) throw new Error('the tap has no runtime release (runtime.json)')

  const installed = await readInstalledRuntimeVersion(env)
  if (installed !== null) {
    const cmp = compareVersions(entry.version, installed)
    if (cmp !== null && cmp <= 0) throw new Error(`Airship Runtime is already at ${installed}`)
  }

  const staging = join(env.home, 'staging')
  await mkdir(staging, { recursive: true })
  const installer = join(staging, `airship-runtime-Setup-${entry.version}.exe`)
  await rm(installer, { force: true }).catch(() => undefined)
  await downloadVerified(entry.url, { sha256: entry.sha256, size: entry.size }, installer)

  const shopDir = join(env.home, 'apps', 'airship-shop')
  const hasShop = existsSync(join(shopDir, MANIFEST_NAME))
  try {
    await spawnRuntimeUpgradeHelper(env, {
      installer,
      runtimeExe,
      restartDir: hasShop ? shopDir : null
    })
  } catch (e) {
    await rm(installer, { force: true }).catch(() => undefined)
    throw e
  }
  return { version: entry.version }
}
