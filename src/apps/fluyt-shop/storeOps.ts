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
  runtimeAssetFor,
  tapEntryMatchProblems,
  type PackageManifest,
  type PlatformId,
  type TapAppEntry
} from '@fluyt/contract'
import { downloadVerified, extractZip } from './download'
import { loadTap, readInstalledRuntimeVersion, type BackendEnv } from './tapOps'
import * as linuxOps from './linuxOps'
import * as winOps from './windowsOps'

function requireSupportedPlatform(): void {
  if (process.platform !== 'win32' && process.platform !== 'linux') {
    throw new Error('this feature is only supported on Windows and Linux')
  }
}

export function runtimeBinaryPath(home: string): string {
  if (process.platform === 'win32') return join(home, 'runtime', 'Fluyt Runtime.exe')
  return process.env.FLUYT_RUNTIME || '/usr/bin/fluyt-runtime'
}

function runtimeMissingError(home: string, runtimeExe: string): Error {
  return process.platform === 'win32'
    ? new Error(`Fluyt Runtime is not installed at ${join(home, 'runtime')}`)
    : new Error(`Fluyt Runtime is not installed at ${runtimeExe} (install the fluyt-runtime .deb)`)
}

async function installShellIntegration(
  env: BackendEnv,
  app: { id: string; name: string; version: string; appDir: string }
): Promise<void> {
  if (process.platform === 'win32') {
    await winOps.installShellIntegration(env, app)
    return
  }
  await linuxOps.installShellIntegration(env, app)
}

async function removeShellIntegration(env: BackendEnv, app: { id: string; name: string }): Promise<void> {
  if (process.platform === 'win32') {
    await winOps.removeShellIntegration(env, app)
    return
  }
  await linuxOps.removeShellIntegration(env, app)
}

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
  requireSupportedPlatform()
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

    if (id === 'fluyt-shop') {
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
  const target = join(env.home, 'apps', 'fluyt-shop')
  // backend.js sits at the root of its own app directory (staged install dir or dev dist/)
  const selfDir = resolve(__dirname)
  if (resolve(target) !== selfDir) {
    throw new Error('Fluyt Shop can update itself only when launched from its installed app directory')
  }
  const ready = join(env.home, 'staging', `fluyt-shop-ready-${Date.now()}`)
  await mkdir(join(env.home, 'staging'), { recursive: true })
  await rename(staged, ready)
  const opts = {
    target,
    staged: ready,
    runtimeExe: runtimeBinaryPath(env.home),
    restartDir: target
  }
  if (process.platform === 'win32') await winOps.spawnSelfSwapHelper(env, opts)
  else await linuxOps.spawnSelfSwapHelper(env, opts)
  return { id: manifest.id, name: manifest.name, version: manifest.version, restarting: true }
}

export async function uninstallApp(idRaw: unknown, env: BackendEnv): Promise<{ id: string }> {
  requireSupportedPlatform()
  const id = requireId(idRaw)
  if (id === 'fluyt-shop') throw new Error('Fluyt Shop cannot uninstall itself')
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
  await rm(join(env.home, 'icons', `${id}.png`), { force: true }).catch(() => undefined)
  return { id }
}

export async function launchApp(idRaw: unknown, env: BackendEnv): Promise<void> {
  requireSupportedPlatform()
  const id = requireId(idRaw)
  const dir = join(env.home, 'apps', id)
  if (!existsSync(join(dir, MANIFEST_NAME))) throw new Error(`${id} is not installed`)
  const runtimeExe = runtimeBinaryPath(env.home)
  if (!existsSync(runtimeExe)) throw runtimeMissingError(env.home, runtimeExe)
  const child = spawn(runtimeExe, [dir], { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
}

export async function upgradeRuntime(sourceRaw: unknown, env: BackendEnv): Promise<{ version: string }> {
  requireSupportedPlatform()
  const runtimeExe = runtimeBinaryPath(env.home)
  if (!existsSync(runtimeExe)) throw runtimeMissingError(env.home, runtimeExe)
  const tap = await loadTap(sourceRaw, env)
  const entry = tap.runtime
  if (!entry || !entry.version) throw new Error('the tap has no runtime release (runtime.json)')

  const platform = platformIdOf(process.platform) as PlatformId
  const asset = runtimeAssetFor(entry, platform)
  if (!asset) throw new Error(`the tap has no runtime package for ${platform}`)

  const installed = await readInstalledRuntimeVersion(env)
  if (installed !== null) {
    const cmp = compareVersions(entry.version, installed)
    if (cmp !== null && cmp <= 0) throw new Error(`Fluyt Runtime is already at ${installed}`)
  }

  const staging = join(env.home, 'staging')
  await mkdir(staging, { recursive: true })
  const shopDir = join(env.home, 'apps', 'fluyt-shop')
  const hasShop = existsSync(join(shopDir, MANIFEST_NAME))

  if (process.platform === 'win32') {
    const installer = join(staging, `fluyt-runtime-Setup-${entry.version}.exe`)
    await rm(installer, { force: true }).catch(() => undefined)
    await downloadVerified(asset.url, asset, installer)
    try {
      await winOps.spawnRuntimeUpgradeHelper(env, {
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

  const deb = join(staging, `fluyt-runtime-${entry.version}-amd64.deb`)
  await rm(deb, { force: true }).catch(() => undefined)
  await downloadVerified(asset.url, asset, deb)
  try {
    await linuxOps.spawnRuntimeUpgradeHelper(env, {
      deb,
      runtimeExe,
      restartDir: hasShop ? shopDir : null
    })
  } catch (e) {
    await rm(deb, { force: true }).catch(() => undefined)
    throw e
  }
  return { version: entry.version }
}
