/**
 * The build command of `@airship/cli`: build an airship React app source directory
 * (main.tsx + main.ts + optional backend.ts, using `@airship/app-kit`) into a runnable
 * Electron app directory at `<app-dir>/dist`, then stage it into `<out>/<id>/`.
 *
 * A plain Electron app directory (no main.tsx, e.g. airship-hello) is validated and
 * staged directly — no framework build, no archive.
 */

import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as viteBuild } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { stageApp } from './stage.mjs'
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
    const skipNames = Object.keys(runtimeDeps).length === 0 ? ['node_modules', 'dist', '.git'] : ['.git']
    const staged = stageApp({ builtDir: source, outRoot, skipNames })
    return { ...staged, builtDir: source }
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

  const staged = stageApp({ builtDir: built, outRoot })
  return { ...staged, builtDir: built }
}
