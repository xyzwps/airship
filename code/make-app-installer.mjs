#!/usr/bin/env node
/**
 * The airship app installer generator (in-repo driver) — wraps dist-apps/<id>.airship into one per-user setup.exe.
 *
 * The pipeline itself lives in @airship/cli (src/cli/lib/installer.mjs); external authors and this entry
 * run the same copy. This file only does the three repo-specific things:
 *   - roster and version: the app list comes from code/app-dirs.mjs, the version is read from src/apps/<id>/package.json;
 *   - makensis: use the copy in the electron-builder cache (just build-runtime downloads it on first run);
 *   - landing spot: release/apps/ plus a same-named .sha256 next to each artifact.
 *
 * The contract is src/apps/specs/package.md (PK-031 ~ PK-035). All wording is baked into the script from
 * @airship/contract, and the icon is the icon.ico taken from the package root (PK-036, prepared at pack time
 * alongside the source image from the app directory) — the installer only takes it, never converts.
 * There is no icon-conversion script left anywhere in the repo.
 *
 * Usage: node code/make-app-installer.mjs <id>    only that one (`just app-installer <id>` packs its package first, then calls this)
 *        node code/make-app-installer.mjs         no id means all apps — same roster source as packing (code/app-dirs.mjs)
 * Artifacts: release/apps/<id>-Setup-<version>.exe + same-named .sha256.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appIds, incompleteApps, incompleteAppsMessage, SRC_APPS } from './app-dirs.mjs'
import { APP_ID_PATTERN, PACKAGE_SUFFIX } from '@airship/contract'
import { buildInstaller, installerScript, nsisText } from '@airship/cli/installer'

export { installerScript, nsisText }

const repo = dirname(dirname(fileURLToPath(import.meta.url)))

/** makensis is the copy in the electron-builder cache: nsis-<version>/<hash>/Bin/makensis.exe */
function findMakensisInCache() {
  const cache = join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache')
  const hint = 'run just build-runtime once first (electron-builder downloads NSIS into the cache), then come back to build the app installers.'
  if (!existsSync(cache)) throw new Error(`cannot find the electron-builder cache directory. ${hint}`)
  for (const dir of readdirSync(cache)) {
    if (!dir.startsWith('nsis-') || dir.startsWith('nsis-resources')) continue
    const root = join(cache, dir)
    for (const sub of readdirSync(root)) {
      const p = join(root, sub)
      if (!statSync(p).isDirectory()) continue
      for (const candidate of [join(p, 'Bin', 'makensis.exe'), join(p, 'makensis.exe')]) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  throw new Error(`no makensis inside the electron-builder cache. ${hint}`)
}

/** One app's installer: read that archive's version and the landing-spot conventions, hand the pipeline to @airship/cli */
function installerFor(id) {
  const appPkgPath = join(SRC_APPS, id, 'package.json')
  if (!existsSync(appPkgPath)) throw new Error(`no such app: src/apps/${id}/package.json is not there`)
  const version = JSON.parse(readFileSync(appPkgPath, 'utf8')).version

  const archive = join(repo, 'dist-apps', `${id}${PACKAGE_SUFFIX}`)
  if (!existsSync(archive)) throw new Error(`no package for ${id}: run just build-apps first`)

  buildInstaller({
    archivePath: archive,
    version,
    publisher: 'xyzwp',
    outDir: join(repo, 'release', 'apps'),
    makensis: findMakensisInCache(),
    log: (line) => console.log(line)
  })
}

async function cli() {
  // No id means every app: the roster shares its source with just build-apps (code/app-dirs.mjs),
  // so the packages and installers that just build produces must come from one batch — never eight here, seven there.
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'))
  if (wanted.length > 1) {
    throw new Error('usage: node code/make-app-installer.mjs [<id>] (no id means every app; for one at a time use just app-installer <id>)')
  }
  if (wanted.length === 1 && !APP_ID_PATTERN.test(wanted[0])) {
    throw new Error('usage: node code/make-app-installer.mjs <id> (the id must have the lowercase-letter-starting shape)')
  }
  const ids = wanted.length === 1 ? wanted : appIds()
  if (ids.length === 0) throw new Error('not a single complete app under src/apps (the roster judgment lives in code/app-dirs.mjs)')
  // When producing the full roster, first ask "is any directory missing just the source image": if it drops off the roster, this run silently builds one installer fewer for that app
  if (wanted.length === 0) {
    const stalled = incompleteApps()
    if (stalled.length > 0) throw new Error(incompleteAppsMessage(stalled))
  }
  if (ids.length > 1) console.log(`building ${ids.length} app installers → release/apps`)
  for (const id of ids) installerFor(id)
}

// Run directly and it enters the CLI; imported by a test case and it does nothing (same arrangement as pack-app.mjs).
const selfPath = fileURLToPath(import.meta.url)
const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(selfPath)
if (invokedDirectly) {
  try {
    await cli()
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e))
    process.exitCode = 1
  }
}
