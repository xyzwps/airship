/**
 * Shared bits of `airship build` / `airship dev` for React app projects:
 * the CSP for production HTML, esbuild options for the Electron-side entry
 * points (main / preload / optional backend), and the `dist/` package.json writer.
 */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build as esbuild } from 'esbuild'
import { WINDOWS_ICON_NAME } from '@airship/contract'

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' blob: 'unsafe-inline'; " +
  "img-src 'self' blob: data:; font-src 'self' data:; frame-src 'self' blob:; " +
  "connect-src 'self' ipc: blob:; worker-src 'self' blob:;"

export function cspPlugin() {
  return {
    name: 'airship-csp',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
    }
  }
}

export const NODE_BUNDLE = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  logLevel: 'warning'
}

export async function bundleNode(entry, outfile) {
  await esbuild({ ...NODE_BUNDLE, entryPoints: [entry], outfile })
}

export async function bundleNodeEntries(entryPoints, outdir) {
  await esbuild({ ...NODE_BUNDLE, entryPoints, outdir })
}

export function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${label} failed to parse (${file}): ${e instanceof Error ? e.message : String(e)}`)
  }
}

export function preloadEntryFor(appDir) {
  const local = join(appDir, 'preload.ts')
  if (existsSync(local)) return local
  try {
    return createRequire(join(appDir, 'package.json')).resolve('@airship/app-kit/preload')
  } catch {
    throw new Error(
      `cannot resolve @airship/app-kit/preload from ${appDir}: add @airship/app-kit to the app's dependencies, or put a preload.ts in the app directory`
    )
  }
}

export function nodeEntryPoints(source) {
  const entries = {
    main: join(source, 'main.ts'),
    preload: preloadEntryFor(source)
  }
  if (existsSync(join(source, 'backend.ts'))) entries.backend = join(source, 'backend.ts')
  return entries
}

export function writeDistApp(source, srcPkg, built) {
  const outPkg = {
    name: srcPkg.name,
    productName: srcPkg.productName,
    version: srcPkg.version,
    ...(srcPkg.description ? { description: srcPkg.description } : {}),
    main: 'main.js'
  }
  writeFileSync(join(built, 'package.json'), JSON.stringify(outPkg, null, 2) + '\n')
  const icon = join(source, WINDOWS_ICON_NAME)
  if (existsSync(icon)) copyFileSync(icon, join(built, WINDOWS_ICON_NAME))
  const titlebarIcon = join(source, 'icon.png')
  if (existsSync(titlebarIcon)) copyFileSync(titlebarIcon, join(built, 'icon.png'))
  if (existsSync(join(source, 'airship.json'))) copyFileSync(join(source, 'airship.json'), join(built, 'airship.json'))
}
