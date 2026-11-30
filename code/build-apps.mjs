#!/usr/bin/env node
/**
 * Build every app one by one and pack it into `dist-apps/<id>.airship/`.
 *
 *   node code/build-apps.mjs              all of them
 *   node code/build-apps.mjs airship-life-game airship-s3     only these
 *   AIRSHIP_APPS_OUT=D:/pkgs node code/build-apps.mjs   change the output dir (used by test cases and debugging)
 *
 * Why "one vite build per app": putting six html entry points into one build lets Rollup extract React
 * into a shared chunk, and the six packages would depend on each other — which is exactly what this
 * layout set out to break. Separate builds are what make "one package carries everything" true.
 *
 * Where the manifest comes from: `src/apps/<id>/app.ts` is TS, and Node cannot run this repo's TS
 * (relative imports without extensions). So vite's transformWithOxc erases the types here, the resulting
 * pure data is imported, and serialized into the package root's `manifest.json`. **The manifest's source
 * of truth remains app.ts**; the copy inside the package is its projection — the same build round produces
 * the projection and the documents, so they cannot drift apart.
 *
 * All intermediates (build output and the type-erased manifest) are written to the system temp directory;
 * only the package itself goes into dist-apps/.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, transformWithOxc } from 'vite'
import { compileBackend, copyIcons } from '@airship/cli'
import { pack, SCHEMA_VERSION } from './pack-app.mjs'
import { appIds, incompleteApps, incompleteAppsMessage, SRC_APPS } from './app-dirs.mjs'

process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING = 'true'

const ROOT = resolve(import.meta.dirname, '..')
const CONFIG = join(ROOT, 'code', 'app.vite.config.mts')
const OUT_ROOT = resolve(process.env.AIRSHIP_APPS_OUT ?? join(ROOT, 'dist-apps'))
// The real sdkVersion is the SDK's own version, not the runtime's — the SDK is on the npm release line
// (the base-package quartet evolves together, docs/version.md), the runtime is on the installer line,
// and reading the root package.json would make the manifest lie
const SDK_VERSION = JSON.parse(readFileSync(join(ROOT, 'src', 'sdk', 'package.json'), 'utf8')).version

/** app.ts → package manifest: erase types, import the pure data, inject the id (the directory name, the single source of truth) and add the three package-format fields */
async function readManifest(dirId, work) {
  const source = readFileSync(join(SRC_APPS, dirId, 'app.ts'), 'utf8')
  const { code } = await transformWithOxc(source, `${dirId}/app.ts`, { loader: 'ts', format: 'esm' })
  const flat = join(work, `${dirId}.app.mjs`)
  writeFileSync(flat, code, 'utf8')
  const mod = await import(pathToFileURL(flat).href)
  const meta = mod.app
  if (!meta) throw new Error(`src/apps/${dirId}/app.ts does not export app`)
  if (meta.id !== undefined) throw new Error(`src/apps/${dirId}/app.ts should not declare id: the packager injects the manifest's id from the app directory name (the single source of truth) — delete this line`)
  return { id: dirId, ...meta, schemaVersion: SCHEMA_VERSION, sdkVersion: SDK_VERSION }
}

function dirBytes(dir) {
  let total = 0
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) total += dirBytes(p)
    else total += statSync(p).size
  }
  return total
}

async function buildOne(dirId, work) {
  const built = join(work, `built-${dirId}`)
  mkdirSync(built, { recursive: true })

  process.env.AIRSHIP_APP_ID = dirId
  process.env.AIRSHIP_APP_OUT = built
  await build({
    configFile: CONFIG,
    // What the config imports is this repo's .ts (the SDK's CSP, its single source of truth) — only the bundle loader can resolve it.
    // Writing bundle explicitly is just intent; vite 8 still checks per native and floods warnings, so that noise is suppressed too —
    // six builds printing the same sentence six times is pointless, and its "the default will become native in the future" is a matter for the vite upgrade.
    configLoader: 'bundle',
    logLevel: 'warn',
    // the inline override beats the file config: across six consecutive builds we cannot assume the previous run's env vars were not reused
    root: join(SRC_APPS, dirId),
    base: './',
    build: { outDir: built, emptyOutDir: true }
  })

  // Icons are a file convention, not an html reference — vite will not move them: the source image for the package root
  // and the stored shell icon icon.ico from the app directory are both copied into the output directory. Same road as the
  // external authors' (it IS the @airship/cli copy): a missing icon.ico or a retired source-image format fails loudly there.
  copyIcons(join(SRC_APPS, dirId), built)

  // The backend follows the file convention: a backend.ts in the app directory is compiled by the pipeline
  // (the @airship/cli one, same road for external authors) into the package root's backend.js; absent means nothing happens.
  // Editing this file requires re-running just build-apps to enter the package
  await compileBackend(join(SRC_APPS, dirId), built)

  const manifest = await readManifest(dirId, work)
  const { file } = await pack({ srcDir: built, outRoot: OUT_ROOT, manifestText: JSON.stringify(manifest, null, 2) })
  // Report the archive size together with the bytes of the artifacts inside it: the former is the distributed
  // artifact, the latter is the true size of "one package carrying everything" (including its own React copy)
  const packed = Math.round(statSync(file).size / 1024)
  const raw = dirBytes(built)
  console.log(
    `  ${dirId.padEnd(8)} ${String(packed).padStart(5)} KB (${Math.round(raw / 1024)} KB unpacked) → ${basename(file)}`
  )
}

async function main() {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'))
  const dirs = appIds()
  if (dirs.length === 0) throw new Error('not a single complete app under src/apps (needs app.ts + index.html + main.tsx + that icon.png)')
  // When producing the full list, first ask "is any directory missing just the source image": they are not in dirs, and without a shout it becomes "eight apps quietly became six" with nobody noticing
  if (wanted.length === 0) {
    const stalled = incompleteApps()
    if (stalled.length > 0) throw new Error(incompleteAppsMessage(stalled))
  }
  const picked = wanted.length > 0 ? dirs.filter((d) => wanted.includes(d)) : dirs
  const missing = wanted.filter((w) => !dirs.includes(w))
  if (missing.length > 0) throw new Error(`these apps do not exist or are incomplete: ${missing.join(', ')} (present in src/apps: ${dirs.join(', ')})`)

  mkdirSync(OUT_ROOT, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'airship-build-'))
  console.log(`packing ${picked.length} packages → ${OUT_ROOT}`)
  try {
    for (const dirId of picked) await buildOne(dirId, work)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e))
  process.exitCode = 1
})
