/**
 * The packing core of `@airship/cli`: takes a **runnable Electron app directory**
 * (the thing `electron <dir>` launches — package.json + built main/preload/renderer +
 * the production node_modules it needs) and packs it into one `<id>.airship` archive.
 *
 * No framework build runs here and no app code is touched: the packer only validates
 * the app's own package.json, projects the archive-root `airship.json`, moves the
 * `icon.ico` already stored at the app directory root, and zips everything.
 * The rules live in `@airship/contract` — the same functions the runtime calls.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import {
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  WINDOWS_ICON_NAME,
  sourceAppProblems
} from '@airship/contract'

/** Rename with retries: on Windows a file just written is briefly held by Defender or the indexer */
export function renameWithRetry(from, to, attempts = 3) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      renameSync(from, to)
      return
    } catch (e) {
      if (i === attempts - 1 || !['EPERM', 'EACCES'].includes(e?.code)) throw e
      sleepSync(120 * (i + 1))
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Flatten the app directory into the zip entry table: package-relative forward-slash paths → bytes */
export function collectEntries(dir, prefix = '', skip = null) {
  const out = {}
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (skip && resolve(p) === skip) continue
    const at = prefix ? `${prefix}/${name}` : name
    if (statSync(p).isDirectory()) {
      Object.assign(out, collectEntries(p, at, skip))
      continue
    }
    out[at] = readFileSync(p)
  }
  return out
}

function readJsonFile(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${label} failed to parse (${file}): ${e instanceof Error ? e.message : String(e)}`)
  }
}

function writeAtomically(finalFile, bytes) {
  const staging = `${finalFile}.tmp-${process.pid}-${Date.now()}`
  const backup = `${finalFile}.prev-${Date.now()}`
  let movedOld = false
  try {
    writeFileSync(staging, bytes)
    if (existsSync(finalFile)) {
      renameWithRetry(finalFile, backup)
      movedOld = true
    }
    renameWithRetry(staging, finalFile)
    if (movedOld) rmSync(backup, { recursive: true, force: true })
  } catch (e) {
    rmSync(staging, { force: true })
    if (movedOld && !existsSync(finalFile) && existsSync(backup)) renameWithRetry(backup, finalFile)
    throw e
  }
}

/**
 * Produce one package: a zip archive with the extension `.airship`.
 * Writes atomically (staging → rename): a failed run never leaves a half-built archive
 * behind and never touches an existing package.
 */
export function packApp({ appDir = '.', outRoot = 'dist-apps' } = {}) {
  const source = resolve(appDir)
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error(`app directory does not exist: ${source}`)
  }
  const pkgFile = join(source, 'package.json')
  if (!existsSync(pkgFile)) {
    throw new Error(
      `no package.json in ${source}: run airship pack on a runnable Electron app directory (the one electron <dir> launches)`
    )
  }
  const packageJson = readJsonFile(pkgFile, 'package.json')

  let airshipJson
  const airshipFile = join(source, MANIFEST_NAME)
  if (existsSync(airshipFile)) airshipJson = readJsonFile(airshipFile, MANIFEST_NAME)

  const root = resolve(outRoot)
  const entries = collectEntries(source, '', root)
  const check = sourceAppProblems({ packageJson, airshipJson, entries: Object.keys(entries) })
  if (check.problems.length > 0) {
    throw new Error(`the app cannot be packed:\n${check.problems.map((r) => '  · ' + r).join('\n')}`)
  }
  if (!(WINDOWS_ICON_NAME in entries)) {
    throw new Error(
      `no ${WINDOWS_ICON_NAME} at the app directory root: the taskbar and shortcut icon is read from disk as a real .ico. ` +
        `Put a multi-size (16~256) icon.ico into the app directory before packing`
    )
  }

  const manifest = check.manifest
  entries[MANIFEST_NAME] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`)

  mkdirSync(root, { recursive: true })
  const finalFile = join(root, `${manifest.id}${PACKAGE_SUFFIX}`)
  // level 9: a package is a shipped file — size matters more than packing speed
  writeAtomically(finalFile, zipSync(entries, { level: 9 }))
  return { file: finalFile, manifest }
}
