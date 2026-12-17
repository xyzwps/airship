/**
 * The build command of `@airship/cli`: build an airship React app source directory
 * (main.tsx + main.ts + optional backend.ts, using `@airship/app-kit`) into a runnable
 * Electron app directory at `<app-dir>/dist`, then pack it with the same `packApp`.
 *
 * A plain Electron app directory (no main.tsx, e.g. airship-hello) is packed as-is —
 * `pack` itself stays a dumb packer for any standard Electron app.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as viteBuild } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { WINDOWS_ICON_NAME } from '@airship/contract'
import { packApp } from './pack.mjs'
import { bundleNodeEntries, cspPlugin, nodeEntryPoints, readJson, writeDistApp } from './app-project.mjs'

export async function buildApp({ appDir = '.', outRoot = 'dist-apps' } = {}) {
  const source = resolve(appDir)
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error(`app directory does not exist: ${source}`)
  }
  const pkgFile = join(source, 'package.json')
  if (!existsSync(pkgFile)) throw new Error(`no package.json in ${source}`)
  const srcPkg = readJson(pkgFile, 'package.json')

  if (!existsSync(join(source, 'main.tsx'))) {
    const runtimeDeps = { ...srcPkg.dependencies, ...srcPkg.optionalDependencies }
    if (Object.keys(runtimeDeps).length === 0) {
      const staged = join(source, 'dist')
      rmSync(staged, { recursive: true, force: true })
      mkdirSync(staged, { recursive: true })
      for (const name of readdirSync(source)) {
        if (name === 'node_modules' || name === 'dist' || name === '.git') continue
        cpSync(join(source, name), join(staged, name), { recursive: true })
      }
      const packed = packApp({ appDir: staged, outRoot })
      return { ...packed, builtDir: staged }
    }
    return packApp({ appDir: source, outRoot })
  }

  const icon = join(source, WINDOWS_ICON_NAME)
  if (!existsSync(icon)) {
    throw new Error(
      `no ${WINDOWS_ICON_NAME} at ${source}: the taskbar and shortcut icon is read from disk as a real .ico. ` +
        `Put a multi-size (16~256) icon.ico into the app directory before building`
    )
  }

  const built = join(source, 'dist')
  rmSync(built, { recursive: true, force: true })
  mkdirSync(built, { recursive: true })

  await viteBuild({
    configFile: false,
    root: source,
    base: './',
    logLevel: 'warn',
    resolve: { dedupe: ['react', 'react-dom', 'react/jsx-runtime'] },
    plugins: [react(), tailwindcss(), cspPlugin()],
    build: {
      outDir: built,
      emptyOutDir: false,
      sourcemap: false,
      modulePreload: { polyfill: false }
    }
  })

  await bundleNodeEntries(nodeEntryPoints(source), built)
  writeDistApp(source, srcPkg, built)

  const packed = packApp({ appDir: built, outRoot })
  return { ...packed, builtDir: built }
}
