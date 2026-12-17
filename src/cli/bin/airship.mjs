#!/usr/bin/env node
/**
 * `airship` — the airship build CLI.
 *
 * An airship app is a standard Electron app: you develop and build it with your own
 * Electron tooling, then stage the runnable app directory (the one `electron <dir>`
 * launches) with a projected `airship.json` and wrap it in an installer. Nothing in the
 * app's code changes.
 *
 *   airship build [app-dir] [--out <dir>]       build an airship React app into <app-dir>/dist, then stage it
 *   airship dev [app-dir]                       run an airship React app in dev mode (Vite HMR + Electron)
 *   airship installer <app-dir> [--out <dir>] [--makensis <path>] [--publisher <name>]
 */

import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildApp } from '../lib/build.mjs'
import { devApp } from '../lib/dev.mjs'
import { buildInstaller, findMakensis } from '../lib/installer.mjs'

const USAGE = `airship — build a standard Electron app into an airship-installable directory

  airship build [app-dir] [--out <dir>]
      Build an airship React app (main.tsx + main.ts + optional backend.ts, importing
      @airship/app-kit) into <app-dir>/dist, a runnable Electron app directory, then
      stage it at <out>/<id>/ with the projected airship.json manifest. An app directory
      without main.tsx is validated and staged as-is. Default app-dir: current directory.
      Default out: dist-apps.

  airship dev [app-dir]
      Run an airship React app in dev mode: Vite dev server for the renderer, watched
      esbuild bundles for main/preload/backend, and Electron pointed at the dev server
      (restarts when main/preload/backend rebuild). A plain Electron app directory is
      launched directly. Default app-dir: current directory.

  airship installer <app-dir> [--out <dir>] [--makensis <path>] [--publisher <name>]
      Wrap a built app directory (contains the projected airship.json) into a per-user
      installer exe that lays the directory into ~/.airship/apps/<id>. Default out: release/apps.

The app id is the app directory's package.json name; there is no id argument.
The only optional airship input in the app directory is airship.json: { "platforms": [...] }.
An icon.ico at the app directory root is optional; when present it is reused as the taskbar and shortcut icon.`

function parseArgv(argv) {
  const [command, ...rest] = argv
  const positionals = []
  const flags = {}
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const key = arg.slice(2)
    const value = rest[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} expects a value`)
    flags[key] = value
    i += 1
  }
  return { command, positionals, flags }
}

function isDirectory(path) {
  return existsSync(path) && statSync(path).isDirectory()
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === 'help') {
    console.log(USAGE)
    return
  }
  const { command, positionals, flags } = parseArgv(argv)

  if (command === 'build') {
    if (positionals.length > 1) throw new Error('usage: airship build [app-dir] [--out <dir>]')
    const appDir = positionals[0] ?? '.'
    const { dir, manifest } = await buildApp({ appDir, outRoot: flags.out ?? 'dist-apps' })
    console.log(`built ${manifest.id}@${manifest.version} → ${dir}`)
    return
  }

  if (command === 'dev') {
    if (positionals.length > 1) throw new Error('usage: airship dev [app-dir]')
    await devApp({ appDir: positionals[0] ?? '.' })
    return
  }

  if (command === 'installer') {
    if (positionals.length !== 1) {
      throw new Error('usage: airship installer <app-dir> [--out <dir>] [--makensis <path>] [--publisher <name>]')
    }
    const appDir = resolve(positionals[0])
    if (!isDirectory(appDir)) throw new Error(`no such app directory: ${appDir}`)
    const makensis = findMakensis({ flag: flags.makensis })
    const { file } = buildInstaller({
      appDir,
      publisher: flags.publisher ?? 'airship',
      outDir: resolve(flags.out ?? 'release/apps'),
      makensis,
      log: (line) => console.log(line)
    })
    console.log(`installer ready: ${file}`)
    return
  }

  throw new Error(`unrecognized command: ${command} (see airship --help)`)
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e))
  process.exitCode = 1
})
