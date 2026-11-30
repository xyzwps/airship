#!/usr/bin/env node
/**
 * `airship` — the command line for airship app authors (from an external project's point of view).
 *
 * Four verbs, the four steps from source code to somebody else's desktop, **none of them takes an id
 * argument** — one project, one app; the id is the project's package.json name, and passing it on the
 * command line again would give it a second source of truth:
 *
 *   airship pack        build and pack it into dist-apps/<id>.airship
 *   airship dev         dev-mode window: the dev server hot-reloads sources, the package only feeds registration (Ctrl-C to tear down)
 *   airship start       run the built artifact directly — the same road as double-clicking the shortcut
 *   airship installer   wrap the package into a per-user installer (NSIS required, see --makensis)
 *
 * All of them run from the project root (app files are located under src/ or the root via cwd).
 * The judgments and the pipeline all live in the lib/ modules; the repo's just recipes run the same code.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PACKAGE_SUFFIX, APP_ID_PATTERN } from '@airship/contract'
import { buildAndPack, runDev, runStart } from '../lib/app-pipeline.mjs'
import { buildInstaller, findMakensis } from '../lib/installer.mjs'

const USAGE = `airship — the command line for airship app authors (run it from the project root)

  airship pack        build and pack it into dist-apps/<id>.airship (--packages changes the output dir)
  airship dev         dev-mode window: sources hot-reload, Ctrl-C to tear down (--port changes the dev server port)
  airship start       build, then run the artifact — the same road as double-clicking the shortcut
  airship installer   wrap the package into a per-user installer exe (needs NSIS installed: makensis)

The id is not a command-line argument: it is the project's package.json name.

Options:
  --packages <dir>    where packages are written / read from, default dist-apps
  --out <dir>         where the installer lands, default release/apps
  --port <port>       dev server port, default 5177
  --version <ver>     installer version; without it, the project root package.json's version is read
  --publisher <name>  publisher shown in the uninstall entry, default airship
  --makensis <path>   point at makensis.exe; alternatively use the AIRSHIP_MAKENSIS environment variable or put it on PATH`

/** Minimal argv table: verb + `--key value`; positional arguments are always rejected — the id's source of truth is package.json's name */
function parseArgv(argv) {
  const [command, ...rest] = argv
  const flags = {}
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (!arg.startsWith('--')) {
      throw new Error(`airship ${command} takes no id: the id is the project's package.json name — just drop "${arg}"`)
    }
    const key = arg.slice(2)
    const value = rest[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} expects a value`)
    flags[key] = value
    i += 1
  }
  return { command, flags }
}

/** The id's source of truth: the project root package.json's name. One project, one app — the command line never takes it a second time */
function readProjectId(projectRoot) {
  const pkgFile = join(projectRoot, 'package.json')
  if (!existsSync(pkgFile)) {
    throw new Error(`no ${pkgFile}: airship commands must run from the app project's root directory`)
  }
  const name = JSON.parse(readFileSync(pkgFile, 'utf8')).name
  if (typeof name !== 'string' || name === '') {
    throw new Error(`${pkgFile} has no name: the app id is exactly that`)
  }
  if (!APP_ID_PATTERN.test(name)) {
    throw new Error(
      `package.json name "${name}" cannot be the app id: 1 to 32 characters, starting with a lowercase letter, then lowercase letters, digits and hyphens only`
    )
  }
  return name
}

/** Installer version: --version > the project root package.json's version */
function installerVersion({ projectRoot, flags }) {
  if (flags.version) return flags.version
  const v = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')).version
  if (typeof v === 'string' && v !== '') return v
  throw new Error(`no version found: pass --version, or write a version in the project root package.json`)
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === 'help') {
    console.log(USAGE)
    return
  }
  const { command, flags } = parseArgv(argv)
  const projectRoot = process.cwd()
  const packagesOut = flags.packages ?? 'dist-apps'

  if (!['pack', 'dev', 'start', 'installer'].includes(command)) {
    throw new Error(`unrecognized command: ${command} (see airship --help)`)
  }
  const id = readProjectId(projectRoot)

  if (command === 'pack') {
    const { file } = await buildAndPack({ projectRoot, id, packagesOut })
    console.log(`packed: ${file}`)
    return
  }
  if (command === 'dev') {
    await runDev({ projectRoot, id, port: Number(flags.port ?? 5177), packagesOut })
    return
  }
  if (command === 'start') {
    process.exitCode = await runStart({ projectRoot, id, packagesOut })
    return
  }

  // installer: consumes an already-packed archive; id and version both come from the project root package.json
  const archivePath = resolve(projectRoot, packagesOut, `${id}${PACKAGE_SUFFIX}`)
  if (!existsSync(archivePath)) {
    throw new Error(`no ${archivePath}: run airship pack first`)
  }
  const makensis = findMakensis({ flag: flags.makensis })
  const { file } = buildInstaller({
    archivePath,
    version: installerVersion({ projectRoot, flags }),
    publisher: flags.publisher ?? 'airship',
    outDir: resolve(projectRoot, flags.out ?? 'release/apps'),
    makensis,
    log: (line) => console.log(line)
  })
  console.log(`installer ready: ${file} (before distributing: the first run will trip SmartScreen — there is no code signing)`)
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e))
  process.exitCode = 1
})
