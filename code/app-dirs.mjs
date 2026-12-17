#!/usr/bin/env node
/**
 * The app roster: a directory under src/apps is an app when it holds a package.json
 * whose name can be an airship id. Both building and installer-making read this one list
 * so the built apps and installers in one build always come from the same batch.
 *
 * Each app is an explicit Electron project: its own package.json (electron, @airship/cli,
 * app-kit and app dependencies, main, build/start scripts); `@airship/cli build` builds
 * and stages it, and this roster drives the installer batch.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { APP_ID_PATTERN } from '@airship/contract'

/** All apps live under this one level */
export const SRC_APPS = join(resolve(import.meta.dirname, '..'), 'src', 'apps')

/** [{ id, dir }] for every app directory with a package.json, sorted by id */
export function apps(srcApps = SRC_APPS) {
  const out = []
  for (const name of readdirSync(srcApps)) {
    const dir = join(srcApps, name)
    if (!statSync(dir).isDirectory()) continue
    const pkgFile = join(dir, 'package.json')
    if (!existsSync(pkgFile)) continue
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
    if (typeof pkg.name !== 'string' || !APP_ID_PATTERN.test(pkg.name)) continue
    out.push({ id: pkg.name, dir })
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}

export function appIds(srcApps = SRC_APPS) {
  return apps(srcApps).map((a) => a.id)
}

export function appDirFor(id, srcApps = SRC_APPS) {
  const found = apps(srcApps).find((a) => a.id === id)
  if (!found) throw new Error(`no such app: ${id} (present: ${appIds(srcApps).join(', ') || 'none'})`)
  return found.dir
}
