import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  LINUX_ICON_NAME,
  MANIFEST_NAME,
  WINDOWS_ICON_NAME,
  isInsideAppPath,
  manifestProblems,
  manifestRejected,
  type PackageManifest
} from '@fluyt/contract'
import { linuxIconFile, taskbarIconFile } from './paths'

export interface LoadedApp {
  manifest: PackageManifest
}

/** Read + validate the app-directory-root `fluyt.json` */
export function readAppManifest(appDir: string): LoadedApp {
  if (!existsSync(appDir) || !statSync(appDir).isDirectory()) {
    throw new Error(`app directory not found: ${appDir}`)
  }
  const manifestPath = join(appDir, MANIFEST_NAME)
  if (!existsSync(manifestPath)) {
    throw new Error(`no ${MANIFEST_NAME} at the app root: ${appDir} — rebuild the app with fluyt build`)
  }
  let manifest: unknown
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    throw new Error(`${MANIFEST_NAME} failed to parse: ${e instanceof Error ? e.message : String(e)}`)
  }
  const problems = manifestProblems(manifest)
  if (problems.length > 0) {
    const label =
      typeof manifest === 'object' && manifest !== null && typeof (manifest as { id?: unknown }).id === 'string'
        ? (manifest as { id: string }).id
        : appDir
    throw new Error(manifestRejected(label, problems))
  }
  return { manifest: manifest as PackageManifest }
}

function syncIcon(source: string, file: string): string | null {
  if (!existsSync(source) || !statSync(source).isFile()) {
    // drop a stale flattened icon from an earlier version that had one
    rmSync(file, { force: true })
    return null
  }
  mkdirSync(dirname(file), { recursive: true })
  const want = readFileSync(source)
  if (existsSync(file) && Buffer.compare(readFileSync(file), want) === 0) return file
  writeFileSync(file, want)
  return file
}

/** Flatten the app-root `icon.ico` to `icons/<id>.ico` when its bytes changed; null when the app has none */
export function syncTaskbarIcon(appDir: string, manifest: PackageManifest): string | null {
  return syncIcon(join(appDir, WINDOWS_ICON_NAME), taskbarIconFile(manifest.id))
}

/** Flatten the app-root `icon.png` to `icons/<id>.png` when its bytes changed; null when the app has none */
export function syncLinuxIcon(appDir: string, manifest: PackageManifest): string | null {
  return syncIcon(join(appDir, LINUX_ICON_NAME), linuxIconFile(manifest.id))
}

/** Resolve the app's `package.json` main entry; refuses escapes and missing files loudly */
export function resolveMainEntry(appDir: string, appPackageJson: unknown): string {
  if (typeof appPackageJson !== 'object' || appPackageJson === null || Array.isArray(appPackageJson)) {
    throw new Error('the app has no usable package.json')
  }
  const mainField = (appPackageJson as { main?: unknown }).main
  const raw = typeof mainField === 'string' && mainField.trim() !== '' ? mainField : 'index.js'
  const rel = raw.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!isInsideAppPath(rel)) {
    throw new Error(`the app's package.json main "${raw}" escapes the app directory`)
  }
  const mainPath = join(appDir, ...rel.split('/'))
  if (!existsSync(mainPath) || !statSync(mainPath).isFile()) {
    throw new Error(`the app's package.json main "${raw}" is not in the app directory (looked for ${rel})`)
  }
  return mainPath
}
