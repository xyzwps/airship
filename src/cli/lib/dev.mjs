/**
 * Dev mode of `@airship/cli`: run a React app project with a Vite dev server for the
 * renderer (HMR), watched esbuild bundles for main/preload/backend, and an Electron
 * process pointed at the dev server. A plain Electron app directory (no main.tsx) is
 * simply launched with Electron.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { context as esbuildContext } from 'esbuild'
import { NODE_BUNDLE, bundleNodeEntries, nodeEntryPoints, readJson, writeDistApp } from './app-project.mjs'

function electronBinaryFor(appDir) {
  try {
    const binary = createRequire(join(appDir, 'package.json'))('electron')
    if (typeof binary === 'string' && binary) return binary
  } catch (e) {
    throw new Error(
      `cannot resolve electron from ${appDir}: add electron to the app's devDependencies (${e instanceof Error ? e.message : String(e)})`
    )
  }
  throw new Error(`cannot resolve electron from ${appDir}: add electron to the app's devDependencies`)
}

async function runPlainElectron(electron, source) {
  const child = spawn(electron, [source], { cwd: source, stdio: 'inherit' })
  const onSignal = () => {
    if (child.exitCode === null) child.kill()
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  const code = await new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  })
  process.off('SIGINT', onSignal)
  process.off('SIGTERM', onSignal)
  if (code !== 0) process.exitCode = code
}

export async function devApp({ appDir = '.' } = {}) {
  const source = resolve(appDir)
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error(`app directory does not exist: ${source}`)
  }
  const pkgFile = join(source, 'package.json')
  if (!existsSync(pkgFile)) throw new Error(`no package.json in ${source}`)
  const srcPkg = readJson(pkgFile, 'package.json')
  const electron = electronBinaryFor(source)

  if (!existsSync(join(source, 'main.tsx'))) {
    await runPlainElectron(electron, source)
    return
  }

  const built = join(source, 'dist')
  rmSync(built, { recursive: true, force: true })
  mkdirSync(built, { recursive: true })
  writeDistApp(source, srcPkg, built)

  const entries = nodeEntryPoints(source)
  await bundleNodeEntries(entries, built)

  const server = await createServer({
    configFile: false,
    root: source,
    logLevel: 'warn',
    resolve: { dedupe: ['react', 'react-dom', 'react/jsx-runtime'] },
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5173, strictPort: false }
  })
  await server.listen()
  const url = server.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${server.config.server.port}/`
  console.log(`dev server: ${url}`)

  let first = true
  let child = null
  let restarting = false
  let restartTimer = null
  let expectedExit = false
  let shuttingDown = false

  let watcher
  try {
    watcher = await esbuildContext({
      ...NODE_BUNDLE,
      entryPoints: entries,
      outdir: built,
      plugins: [
        {
          name: 'airship-dev-watch',
          setup(build) {
            build.onEnd((result) => {
              const wasFirst = first
              first = false
              if (wasFirst || result.errors.length > 0) return
              scheduleRestart()
            })
          }
        }
      ]
    })
  } catch (e) {
    await server.close()
    throw e
  }
  await watcher.watch()

  function spawnElectron() {
    const proc = spawn(electron, [source], {
      cwd: source,
      env: { ...process.env, AIRSHIP_DEV_SERVER_URL: url },
      stdio: 'inherit'
    })
    child = proc
    proc.on('exit', (code, signal) => {
      if (child === proc) child = null
      if (shuttingDown || expectedExit) return
      void shutdown(code ?? (signal ? 1 : 0))
    })
    proc.on('error', (err) => {
      console.error(`failed to launch electron: ${err.message}`)
      void shutdown(1)
    })
  }

  async function stopElectron() {
    const proc = child
    if (!proc || proc.exitCode !== null) return
    expectedExit = true
    await new Promise((resolve) => {
      proc.once('exit', resolve)
      proc.kill()
    })
    expectedExit = false
  }

  async function shutdown(code = 0) {
    if (shuttingDown) return
    shuttingDown = true
    if (restartTimer) clearTimeout(restartTimer)
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    await stopElectron()
    await watcher.dispose().catch(() => {})
    await server.close().catch(() => {})
    process.exit(code)
  }

  function scheduleRestart() {
    if (shuttingDown || restarting) return
    restarting = true
    restartTimer = setTimeout(() => {
      restartTimer = null
      void (async () => {
        if (shuttingDown) return
        await stopElectron()
        if (shuttingDown) return
        spawnElectron()
        restarting = false
      })()
    }, 80)
  }

  const onSignal = () => {
    void shutdown(0)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  spawnElectron()
}
