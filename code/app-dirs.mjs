#!/usr/bin/env node
/**
 * The single judgment for the app roster: a directory counts as an app only when it has
 * `app.ts` + `index.html` + `main.tsx` + that `icon.png` all at once.
 *
 * Why its own file: both packing (`build-apps.mjs`) and installer-making (`make-app-installer.mjs`)
 * need this roster. Written twice, the judgment produces release artifacts that disagree —
 * "eight packages packed, only seven installers wrapped" — and now that `just build` produces both in
 * one command, no human eyeball-compare would catch that divergence.
 *
 * A directory missing only the source image must not vanish from the roster quietly: `incompleteApps()`
 * lists it separately, and the two full-roster entries fail loudly on it (otherwise "eight apps" becomes
 * "six" and nothing says so).
 *
 * Meant to be loaded directly by Node, so this repo's TS rule "relative imports carry extensions" does
 * not apply here (it already is .mjs).
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ICON_NAME, ICON_PATTERN } from '@airship/contract'

/** All apps live under this one level (`templates/app` is the reference template and is not on the roster) */
export const SRC_APPS = join(resolve(import.meta.dirname, '..'), 'src', 'apps')

/** The three code files are all there but the source image is not — an app directory, just not a valid one */
function codeFiles(dir) {
  return ['app.ts', 'index.html', 'main.tsx'].every((name) => existsSync(join(dir, name)))
}

/** Ids of complete apps, lexicographic (the same order packing uses) */
export function appIds(srcApps = SRC_APPS) {
  return readdirSync(srcApps)
    .filter((name) => isAppDir(join(srcApps, name)))
    .sort()
}

/** App directories missing only the source image, lexicographic */
export function incompleteApps(srcApps = SRC_APPS) {
  return readdirSync(srcApps)
    .filter((name) => {
      const dir = join(srcApps, name)
      return statSync(dir).isDirectory() && codeFiles(dir) && !readdirSync(dir).some((n) => ICON_PATTERN.test(n))
    })
    .sort()
}

/** The sentence read out when the full roster is produced: name the directories missing the source image, and why they cannot be skipped silently */
export function incompleteAppsMessage(names) {
  const who = names.map((n) => `src/apps/${n}`).join(', ')
  return `these app directories have no source image: ${who} — only ${ICON_NAME} counts as the source image (svg / jpg / jpeg / webp are retired; neither packing nor install converts formats). Add the image before packing, otherwise they vanish quietly from the pack, installer and screenshot rosters`
}

function isAppDir(dir) {
  if (!statSync(dir).isDirectory()) return false
  return (
    existsSync(join(dir, 'app.ts')) &&
    existsSync(join(dir, 'index.html')) &&
    existsSync(join(dir, 'main.tsx')) &&
    readdirSync(dir).some((n) => ICON_PATTERN.test(n))
  )
}
