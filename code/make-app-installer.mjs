#!/usr/bin/env node
/**
 * In-repo installer generator: wraps `dist-apps/<id>.airship` into a per-user setup.exe
 * (`release/apps/<id>-Setup-<version>.exe` + same-named .sha256).
 *
 * The pipeline lives in @airship/cli (same code external authors run); this file only
 * supplies the repo-specific bits: roster from code/app-dirs.mjs, makensis from the
 * electron-builder cache, output into release/apps.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appIds, appDirFor } from './app-dirs.mjs'
import { APP_ID_PATTERN, PACKAGE_SUFFIX } from '@airship/contract'
import { buildInstaller } from '@airship/cli'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))

/** makensis is the copy in the electron-builder cache: nsis-<version>/<hash>/Bin/makensis.exe */
function findMakensisInCache() {
  const cache = join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache')
  const hint = 'run just build-runtime once first (electron-builder downloads NSIS into the cache), then build app installers.'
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

function installerFor(id) {
  appDirFor(id) // confirms the app exists on the roster
  const archive = join(repo, 'dist-apps', `${id}${PACKAGE_SUFFIX}`)
  if (!existsSync(archive)) throw new Error(`no package for ${id}: run just build-apps first`)
  buildInstaller({
    archivePath: archive,
    publisher: 'xyzwp',
    outDir: join(repo, 'release', 'apps'),
    makensis: findMakensisInCache(),
    log: (line) => console.log(line)
  })
}

try {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'))
  if (wanted.length > 1) throw new Error('usage: node code/make-app-installer.mjs [<id>]')
  if (wanted.length === 1 && !APP_ID_PATTERN.test(wanted[0])) {
    throw new Error('usage: node code/make-app-installer.mjs <id> (id must be lowercase-letter-starting)')
  }
  const ids = wanted.length === 1 ? wanted : appIds()
  if (ids.length === 0) throw new Error('no apps under src/apps')
  if (ids.length > 1) console.log(`building ${ids.length} app installers → release/apps`)
  for (const id of ids) installerFor(id)
} catch (e) {
  console.error(String(e instanceof Error ? e.message : e))
  process.exitCode = 1
}
