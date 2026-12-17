/**
 * Stage a runnable Electron app directory into an airship-installable directory:
 * validate it with the contract, copy it to `<outRoot>/<id>/` (atomically, staging
 * then rename) and write the projected manifest `airship.json` at its root.
 *
 * There is no archive layer: the installed app directory is the build output itself.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { MANIFEST_NAME, sourceAppProblems } from '@airship/contract'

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

function readJsonFile(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${label} failed to parse (${file}): ${e instanceof Error ? e.message : String(e)}`)
  }
}

function shouldSkip(source, absPath, skip) {
  for (const s of skip) {
    const r = relative(s, absPath)
    if (r === '' || (!r.startsWith('..') && !r.startsWith(sep))) return true
  }
  return false
}

/** File entries relative to source with forward slashes, honoring the skip set */
export function collectEntries(source, skip = []) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (shouldSkip(source, p, skip)) continue
      if (statSync(p).isDirectory()) {
        walk(p)
        continue
      }
      out.push(relative(source, p).split(sep).join('/'))
    }
  }
  walk(source)
  return out
}

function copyTree(source, dest, skip) {
  mkdirSync(dest, { recursive: true })
  for (const name of readdirSync(source)) {
    const p = join(source, name)
    if (shouldSkip(source, p, skip)) continue
    if (statSync(p).isDirectory()) {
      copyTree(p, join(dest, name), skip)
      continue
    }
    copyFileSync(p, join(dest, name))
  }
}

/**
 * Stage one built app directory into `<outRoot>/<id>/`.
 * `skipNames` are top-level entries of `builtDir` that belong to the project but not to
 * the installed app (e.g. node_modules when the app has no runtime dependencies).
 */
export function stageApp({ builtDir = '.', outRoot = 'dist-apps', skipNames = [] } = {}) {
  const source = resolve(builtDir)
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error(`app directory does not exist: ${source}`)
  }
  const pkgFile = join(source, 'package.json')
  if (!existsSync(pkgFile)) {
    throw new Error(
      `no package.json in ${source}: stage a runnable Electron app directory (the one electron <dir> launches)`
    )
  }
  const packageJson = readJsonFile(pkgFile, 'package.json')

  const airshipFile = join(source, MANIFEST_NAME)
  const airshipJson = existsSync(airshipFile) ? readJsonFile(airshipFile, MANIFEST_NAME) : undefined

  const root = resolve(outRoot)
  const skip = [root, ...skipNames.map((n) => join(source, n))]
  const entries = collectEntries(source, skip)
  const check = sourceAppProblems({ packageJson, airshipJson, entries })
  if (check.problems.length > 0) {
    throw new Error(`the app cannot be built:\n${check.problems.map((r) => '  · ' + r).join('\n')}`)
  }
  const manifest = check.manifest

  mkdirSync(root, { recursive: true })
  const target = join(root, manifest.id)
  const staging = join(root, `.${manifest.id}.tmp-${process.pid}-${Date.now()}`)
  const backup = join(root, `.${manifest.id}.old-${process.pid}-${Date.now()}`)
  let movedOld = false
  try {
    rmSync(staging, { recursive: true, force: true })
    copyTree(source, staging, skip)
    writeFileSync(join(staging, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    if (existsSync(target)) {
      rmSync(backup, { recursive: true, force: true })
      renameWithRetry(target, backup)
      movedOld = true
    }
    renameWithRetry(staging, target)
    if (movedOld) rmSync(backup, { recursive: true, force: true })
  } catch (e) {
    rmSync(staging, { recursive: true, force: true })
    if (movedOld && !existsSync(target) && existsSync(backup)) renameWithRetry(backup, target)
    throw e
  }
  return { dir: target, manifest }
}
