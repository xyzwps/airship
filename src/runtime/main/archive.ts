import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import {
  MANIFEST_NAME,
  WINDOWS_ICON_NAME,
  isInsidePackagePath,
  manifestProblems,
  packageRejected,
  type PackageManifest
} from '@airship/contract'
import { appInstallDir, extractionStamp, taskbarIconFile, unpackedAppDir } from './paths'

export interface LoadedPackage {
  manifest: PackageManifest
  archiveBytes: Uint8Array
}

/** Read + validate the archive-root `airship.json` without decompressing the rest of the archive */
export function readArchiveManifest(archivePath: string): LoadedPackage {
  if (!existsSync(archivePath)) throw new Error(`package not found: ${archivePath}`)
  const archiveBytes = new Uint8Array(readFileSync(archivePath))

  let manifestBytes: Uint8Array | undefined
  try {
    manifestBytes = unzipSync(archiveBytes, { filter: (f) => f.name === MANIFEST_NAME })[MANIFEST_NAME]
  } catch (e) {
    throw new Error(`package is not a readable zip archive: ${archivePath} (${e instanceof Error ? e.message : String(e)})`)
  }
  if (!manifestBytes) {
    throw new Error(`no ${MANIFEST_NAME} at the package root: ${archivePath} — repack it with airship pack`)
  }

  let manifest: unknown
  try {
    manifest = JSON.parse(strFromU8(manifestBytes))
  } catch (e) {
    throw new Error(`${MANIFEST_NAME} failed to parse: ${e instanceof Error ? e.message : String(e)}`)
  }
  const problems = manifestProblems(manifest)
  if (problems.length > 0) {
    const label =
      typeof manifest === 'object' && manifest !== null && typeof (manifest as { id?: unknown }).id === 'string'
        ? (manifest as { id: string }).id
        : archivePath
    throw new Error(packageRejected(label, problems))
  }
  return { manifest: manifest as PackageManifest, archiveBytes }
}

function stampFor(archivePath: string, manifest: PackageManifest): string {
  const st = statSync(archivePath)
  return JSON.stringify({ size: st.size, mtimeMs: st.mtimeMs, id: manifest.id, version: manifest.version })
}

/**
 * Extract the package into `apps/<id>/app`, reusing the previous extraction when the
 * archive has not changed (size + mtime + version stamp). Extraction is staged then
 * swapped in: a failure never leaves a half-extracted app directory passing as ready,
 * and every entry path is checked to stay inside the package.
 */
export function ensureExtracted(archivePath: string, loaded: LoadedPackage): string {
  const { manifest, archiveBytes } = loaded
  const dest = unpackedAppDir(manifest.id)
  const stampPath = extractionStamp(manifest.id)
  const stamp = stampFor(archivePath, manifest)
  if (existsSync(dest) && existsSync(stampPath) && readFileSync(stampPath, 'utf8') === stamp) return dest

  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(archiveBytes)
  } catch (e) {
    throw new Error(`package archive is damaged: ${e instanceof Error ? e.message : String(e)}`)
  }

  const base = appInstallDir(manifest.id)
  mkdirSync(base, { recursive: true })
  const staging = join(base, `app.tmp-${process.pid}-${Date.now()}`)
  const backup = join(base, `app.old-${process.pid}-${Date.now()}`)
  try {
    rmSync(staging, { recursive: true, force: true })
    mkdirSync(staging, { recursive: true })
    for (const [name, data] of Object.entries(files)) {
      if (!isInsidePackagePath(name.replace(/\/$/, ''))) {
        throw new Error(`package contains an unsafe entry path: ${JSON.stringify(name)}`)
      }
      const target = join(staging, name)
      if (name.endsWith('/')) {
        mkdirSync(target, { recursive: true })
        continue
      }
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, data)
    }

    let movedOld = false
    if (existsSync(dest)) {
      rmSync(backup, { recursive: true, force: true })
      renameSync(dest, backup)
      movedOld = true
    }
    renameSync(staging, dest)
    if (movedOld) rmSync(backup, { recursive: true, force: true })
    writeFileSync(stampPath, stamp, 'utf8')
    return dest
  } catch (e) {
    rmSync(staging, { recursive: true, force: true })
    if (existsSync(backup) && !existsSync(dest)) renameSync(backup, dest)
    throw e
  }
}

/** Flatten the archive-root `icon.ico` to `icons/<id>.ico` when its bytes changed; null when the package has none */
export function extractTaskbarIcon(loaded: LoadedPackage): string | null {
  const { manifest, archiveBytes } = loaded
  const entry = unzipSync(archiveBytes, { filter: (f) => f.name === WINDOWS_ICON_NAME })[WINDOWS_ICON_NAME]
  const file = taskbarIconFile(manifest.id)
  if (!entry) {
    // drop a stale flattened icon from an earlier package that had one
    rmSync(file, { force: true })
    return null
  }
  mkdirSync(dirname(file), { recursive: true })
  const want = Buffer.from(entry)
  if (existsSync(file) && Buffer.compare(readFileSync(file), want) === 0) return file
  writeFileSync(file, want)
  return file
}

/** Resolve the extracted app's `package.json` main entry; refuses escapes and missing files loudly */
export function resolveMainEntry(appDir: string, appPackageJson: unknown): string {
  if (typeof appPackageJson !== 'object' || appPackageJson === null || Array.isArray(appPackageJson)) {
    throw new Error('the extracted app has no usable package.json')
  }
  const mainField = (appPackageJson as { main?: unknown }).main
  const raw = typeof mainField === 'string' && mainField.trim() !== '' ? mainField : 'index.js'
  const rel = raw.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!isInsidePackagePath(rel)) {
    throw new Error(`the app's package.json main "${raw}" escapes the app directory`)
  }
  const mainPath = join(appDir, ...rel.split('/'))
  if (!existsSync(mainPath) || !statSync(mainPath).isFile()) {
    throw new Error(`the app's package.json main "${raw}" is not in the package (looked for ${rel})`)
  }
  return mainPath
}
