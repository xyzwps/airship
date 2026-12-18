#!/usr/bin/env node
/**
 * Assemble the Linux runtime .deb from electron-builder's unpacked runtime and the
 * built Fluyt Shop payload:
 *
 *   node code/make-deb.mjs [--unpacked <dir>] [--shop <dir>] [--icon <png>]
 *                          [--out <dir>] [--version <semver>]
 *
 * Layout:
 *   /opt/fluyt/                         Electron runtime (resources/app.asar only)
 *   /usr/bin/fluyt-runtime -> /opt/fluyt/fluyt-runtime
 *   /usr/bin/fluyt-shop                 per-user bootstrap wrapper for Fluyt Shop
 *   /usr/share/fluyt/fluyt-shop/        first-launch Shop seed
 *   /usr/share/applications/fluyt-fluyt-shop.desktop
 *   /usr/share/icons/hicolor/256x256/apps/fluyt-runtime.png
 *
 * The package is built with dpkg-deb directly so the install paths are exact and no fpm
 * download is needed. First-launch seeding happens in the wrapper (system packages cannot
 * write into each user's home); an existing ~/.fluyt/apps/fluyt-shop is always kept.
 */

import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { debFileName, debianVersion } from './runtime-artifact.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const linuxBuild = join(repo, 'src', 'runtime', 'build', 'linux')

const fail = (message) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) fail(`unexpected argument: ${arg}`)
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) fail(`missing value for --${key}`)
    flags[key] = value
    i += 1
  }
  return flags
}

function dirSize(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) total += dirSize(full)
    else total += lstatSync(full).size
  }
  return total
}

const flags = parseArgs(process.argv.slice(2))
const runtimePkg = JSON.parse(readFileSync(join(repo, 'src', 'runtime', 'package.json'), 'utf8'))
const version = flags.version ?? runtimePkg.version
const unpacked = resolve(flags.unpacked ?? join(repo, 'release', 'linux-unpacked'))
const shopDir = resolve(flags.shop ?? join(repo, 'dist-apps', 'fluyt-shop'))
const iconFile = resolve(flags.icon ?? join(repo, 'src', 'runtime', 'assets', 'icon.png'))
const outDir = resolve(flags.out ?? join(repo, 'release'))

if (!existsSync(unpacked)) fail(`unpacked runtime directory not found: ${unpacked} (run electron-builder --linux dir first)`)
if (!existsSync(join(unpacked, 'fluyt-runtime'))) fail(`unpacked runtime lacks fluyt-runtime: ${unpacked}`)
const resourcesDir = join(unpacked, 'resources')
if (!existsSync(join(resourcesDir, 'app.asar'))) fail(`unpacked runtime lacks resources/app.asar: ${unpacked}`)
const extraResources = existsSync(resourcesDir)
  ? readdirSync(resourcesDir).filter((name) => name !== 'app.asar')
  : []
if (extraResources.length > 0) fail(`runtime resources must not carry anything beyond app.asar: ${extraResources.join(', ')}`)
if (existsSync(join(unpacked, 'fluyt-shop'))) fail('unpacked runtime must not carry fluyt-shop; the Shop seed belongs under /usr/share/fluyt')
if (existsSync(join(unpacked, 'install.sh'))) fail('unpacked runtime must not carry install.sh; the system package is a .deb')

if (!existsSync(join(shopDir, 'fluyt.json')) || !existsSync(join(shopDir, 'package.json'))) {
  fail(`built Fluyt Shop payload not found: ${shopDir} (run just build-shop first)`)
}
if (!existsSync(iconFile)) fail(`runtime icon not found: ${iconFile}`)

for (const name of ['fluyt-shop.sh', 'fluyt-fluyt-shop.desktop', 'postinst', 'postrm']) {
  if (!existsSync(join(linuxBuild, name))) fail(`missing Linux package asset: ${join(linuxBuild, name)}`)
}

const root = mkdtempSync(join(tmpdir(), 'fluyt-deb-'))
try {
  const optDir = join(root, 'opt', 'fluyt')
  mkdirSync(dirname(optDir), { recursive: true })
  cpSync(unpacked, optDir, { recursive: true, dereference: true })
  chmodSync(join(optDir, 'fluyt-runtime'), 0o755)
  if (existsSync(join(optDir, 'chrome-sandbox'))) chmodSync(join(optDir, 'chrome-sandbox'), 0o755)

  mkdirSync(join(root, 'usr', 'bin'), { recursive: true })
  symlinkSync('/opt/fluyt/fluyt-runtime', join(root, 'usr', 'bin', 'fluyt-runtime'))
  copyFileSync(join(linuxBuild, 'fluyt-shop.sh'), join(root, 'usr', 'bin', 'fluyt-shop'))
  chmodSync(join(root, 'usr', 'bin', 'fluyt-shop'), 0o755)

  const seedDir = join(root, 'usr', 'share', 'fluyt', 'fluyt-shop')
  mkdirSync(dirname(seedDir), { recursive: true })
  cpSync(shopDir, seedDir, { recursive: true, dereference: true })

  const applicationsDir = join(root, 'usr', 'share', 'applications')
  mkdirSync(applicationsDir, { recursive: true })
  copyFileSync(
    join(linuxBuild, 'fluyt-fluyt-shop.desktop'),
    join(applicationsDir, 'fluyt-fluyt-shop.desktop')
  )

  const iconDir = join(root, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps')
  mkdirSync(iconDir, { recursive: true })
  copyFileSync(iconFile, join(iconDir, 'fluyt-runtime.png'))

  const controlDir = join(root, 'DEBIAN')
  mkdirSync(controlDir, { recursive: true })
  const installedBytes = dirSize(join(root, 'opt')) + dirSize(join(root, 'usr'))
  const control = `Package: fluyt-runtime
Version: ${debianVersion(version)}
Section: utils
Priority: optional
Architecture: amd64
Depends: libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0
Recommends: pkexec
Installed-Size: ${Math.ceil(installedBytes / 1024)}
Maintainer: xyzwps <xyzwps@users.noreply.github.com>
Homepage: https://github.com/xyzwps/fluyt
Description: shared Electron runtime for fluyt apps
 Fluyt Runtime is a shared Electron runtime that launches standard Electron
 apps from their installed directories. Per-user apps and data live under
 ~/.fluyt.
`
  writeFileSync(join(controlDir, 'control'), control, 'utf8')
  for (const script of ['postinst', 'postrm']) {
    copyFileSync(join(linuxBuild, script), join(controlDir, script))
    chmodSync(join(controlDir, script), 0o755)
  }

  mkdirSync(outDir, { recursive: true })
  const outFile = join(outDir, debFileName(version))
  rmSync(outFile, { force: true })
  const result = spawnSync('dpkg-deb', ['--root-owner-group', '--build', root, outFile], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  if (result.error) fail(`cannot run dpkg-deb: ${result.error.message}`)
  if (result.status !== 0) {
    fail(`dpkg-deb failed: ${(result.stderr || result.stdout || '').trim()}`)
  }
  console.log(`✓ Debian package ${outFile}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
