/**
 * Read the app manifest: `app.ts` is TS, and Node cannot eat this repo's relative imports with `.ts`
 * extensions — but the manifest is **pure data**, so vite's transformWithOxc erases the types and the
 * resulting projection can be imported directly.
 *
 * This is exactly the road the in-repo `code/build-apps.mjs` takes: after the template is copied out,
 * the manifest's source of truth remains `app.ts` in the app directory; the `manifest.json` inside the
 * package is only its projection.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { SCHEMA_VERSION } from '@airship/contract'

/** Which @airship/sdk is installed in this project — the package manifest's sdkVersion must say exactly that version (same build, no lying) */
export function installedSdkVersion() {
  const requireFromHere = createRequire(import.meta.url)
  try {
    const pkgFile = requireFromHere.resolve('@airship/sdk/package.json')
    return JSON.parse(readFileSync(pkgFile, 'utf8')).version
  } catch {
    throw new Error('cannot read the @airship/sdk version: the project being packed must install it first (npm i @airship/sdk)')
  }
}

/** app.ts → package manifest: erase types, import the pure data, inject the id (its single source of truth is package.json's name) and add the two package-format fields */
export async function readAppManifest({ appTs, workDir, id, sdkVersion }) {
  const { transformWithOxc } = await import('vite')
  const source = readFileSync(appTs, 'utf8')
  const { code } = await transformWithOxc(source, appTs, { loader: 'ts', format: 'esm' })
  const flat = join(workDir, `app-${process.pid}-${Date.now()}.mjs`)
  writeFileSync(flat, code, 'utf8')
  const mod = await import(pathToFileURL(flat).href)
  const meta = mod.app
  if (!meta) throw new Error(`${appTs} does not export app`)
  if (meta.id !== undefined) {
    throw new Error(
      `${appTs} should not declare id: the packager injects the manifest's id from package.json's name (the single source of truth) — delete this line`
    )
  }
  return { id, ...meta, schemaVersion: SCHEMA_VERSION, sdkVersion: sdkVersion ?? installedSdkVersion() }
}

/** Find the manifest source file in the app directory: app.ts first, app.mjs / app.js also accepted (pure JS projects need no TS toolchain) */
export function findAppManifestFile(appDir) {
  for (const name of ['app.ts', 'app.mjs', 'app.js']) {
    const p = join(appDir, name)
    if (existsSync(p)) return p
  }
  return null
}
