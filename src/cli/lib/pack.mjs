/**
 * The packing core of `@airship/cli` — turns an **already built** output directory into one airship
 * package: validate → flatten into an entry table → stage icon.ico → zipSync → write `<id>.airship`
 * (just a zip with a different extension).
 *
 * The judgment lives in **one place only: `@airship/contract`** — the packing side and the runtime
 * registration side call the same functions; the old state of "Node cannot resolve this repo's TS, so
 * each side wrote its own copy and tests pinned them equal" retired together with contract's dist.
 * What remains here is disk mechanics plus the PK-007 discipline (stage then rename — on failure, not
 * one byte is left behind).
 *
 * `icon.ico` has exactly one road (PK-036 / PK-039): the multi-size ico **supplied** in the output
 * directory — packing only moves it, never converts; absence fails loudly — no silent downgrade to
 * "the taskbar wears the runtime's icon". The eight in-repo apps supply theirs the same way (stored at
 * `src/apps/<id>/icon.ico`, carried into the output directory by `code/build-apps.mjs` alongside the
 * source image).
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import {
  ICON_NAME,
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  WINDOWS_ICON_NAME,
  entryOf,
  packageLayoutProblems,
  packageManifestProblems,
  referenceProblems
} from '@airship/contract'

/**
 * Rename with retries: on Windows a directory just written is briefly held by Defender or the Explorer
 * indexer, so one rename often gets EPERM. This does not swallow errors — after three failed attempts
 * the original throw goes up, so the caller sees "the package was not installed" instead of imagining
 * it was.
 */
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

/**
 * Flatten the build output directory into the zip's entry table: entry names are package-relative
 * paths (forward slashes), values are bytes.
 *
 * The `manifest.json` in the source directory is dropped — the package root carries the validated copy,
 * not whatever draft may sit in the build output.
 */
export function collectEntries(dir, prefix = '') {
  const out = {}
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const at = prefix ? `${prefix}/${name}` : name
    if (statSync(p).isDirectory()) {
      Object.assign(out, collectEntries(p, at))
      continue
    }
    if (!prefix && name === MANIFEST_NAME) continue
    out[at] = readFileSync(p)
  }
  return out
}

/**
 * Produce one package: **a zip archive with the extension `.airship`**.
 *
 * PK-007: write `<id>.airship.tmp-<pid>-<timestamp>` first, then rename to the final name.
 * If any step fails midway, the old package is intact and no half-built file stays in the package root —
 * a half-built archive would only ever read as "unreadable", which is worse than absent.
 */
export function packPackage({ srcDir, outRoot, manifestText, manifest: manifestIn }) {
  const source = resolve(srcDir)
  const root = resolve(outRoot)
  if (!existsSync(source)) throw new Error(`build output directory does not exist: ${source}`)
  mkdirSync(root, { recursive: true })

  let manifest = manifestIn
  if (manifest === undefined) {
    const file = join(source, MANIFEST_NAME)
    const text = manifestText ?? (existsSync(file) ? readFileSync(file, 'utf8') : null)
    if (text === null) {
      throw new Error(`${MANIFEST_NAME} is missing: found neither in the build output ${source} nor via --manifest`)
    }
    try {
      manifest = JSON.parse(text)
    } catch (e) {
      throw new Error(`${MANIFEST_NAME} failed to parse: ${e.message}`)
    }
  }

  const problems = packageManifestProblems(manifest)
  if (problems.length > 0) throw new Error(`the manifest failed the shape check:\n${problems.join('\n')}`)

  const entries = collectEntries(source)

  // PK-004 / PK-038: the entry, the icon and the backend entry must all really be in the build output
  const layout = packageLayoutProblems(manifest, Object.keys(entries))
  if (layout.length > 0) throw new Error(`the package failed the shape check:\n${layout.join('\n')}`)

  // PK-036 / PK-039: the shell icon at the package root is prepared by the app author; packing only moves it, never converts.
  // The check runs before any write — when the icon cannot be found the old package has not been touched by one byte,
  // and no half-built file stays in the package root (the same discipline as PK-007).
  if (!(WINDOWS_ICON_NAME in entries)) {
    throw new Error(
      `no ${WINDOWS_ICON_NAME} at the package root: the shell icon for the taskbar and the shortcut is read from disk as a real .ico. ` +
        `Put a multi-size (16~256) icon.ico into the build output before packing — ` +
        `it is not a second icon; the root source image (${ICON_NAME}) is still required`
    )
  }

  // PK-006: not one reference in the entry document may point outside the package
  const entry = entryOf(manifest)
  const refs = referenceProblems(readFileSync(join(source, entry), 'utf8'))
  if (refs.length > 0) throw new Error(`the package failed the shape check:\n${refs.join('\n')}`)

  const id = manifest.id
  const finalFile = join(root, `${id}${PACKAGE_SUFFIX}`)
  const staging = join(root, `${id}${PACKAGE_SUFFIX}.tmp-${process.pid}-${Date.now()}`)
  const backup = join(root, `${id}${PACKAGE_SUFFIX}.prev-${Date.now()}`)
  let movedOld = false

  try {
    entries[MANIFEST_NAME] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`)
    // level 9: a package is a file shipped out — size matters more than packing speed (measured: the eight packages together are roughly half the size of the directories)
    writeFileSync(staging, zipSync(entries, { level: 9 }))

    if (existsSync(finalFile)) {
      renameWithRetry(finalFile, backup)
      movedOld = true
    }
    renameWithRetry(staging, finalFile)
    if (movedOld) rmSync(backup, { recursive: true, force: true })
  } catch (e) {
    rmSync(staging, { force: true })
    // if the old package was moved aside it must be moved back: a failed packing run may not leave a good package somewhere invisible
    if (movedOld && !existsSync(finalFile) && existsSync(backup)) renameWithRetry(backup, finalFile)
    throw e
  }

  return { file: finalFile, manifest }
}
