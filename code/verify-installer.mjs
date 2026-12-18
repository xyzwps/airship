/**
 * Post-build self-check (the counterpart of wslc-desktop's `just verify-installer`).
 *
 * It checks the release package for the current platform:
 *   1. whether release/ holds a package whose name matches src/runtime/package.json's version;
 *   2. whether it looks like a Windows NSIS installer or a Debian package (ar header + dpkg-deb metadata);
 *   3. whether the .sha256 next to it is written (for shipping against transfer tampering);
 *   4. whether the runtime payload stays pure — resources/ must not carry any app — while the
 *      bundled Fluyt Shop first-install seed sits in its platform-specific place (Windows next to
 *      the runtime; Linux under /usr/share/fluyt/fluyt-shop);
 *   5. whether the Linux package carries the expected system layout (/opt/fluyt, /usr/bin launchers,
 *      desktop entry) and no leftover install.sh / fluyt-apps;
 *   6. whether runtime's own output has no renderer target, and no launcher channel left in it.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { debFileName, debianVersion } from './runtime-artifact.mjs'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))
// The version's source of truth is the runtime package: both the installer file name and the exe's file version come from its package.json
const pkg = JSON.parse(readFileSync(join(repo, 'src', 'runtime', 'package.json'), 'utf8'))
const release = join(repo, 'release')

const fail = (message) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

if (!existsSync(release)) fail('no release/ directory yet, run just build-runtime first')

if (process.platform === 'win32') {
  const exes = readdirSync(release).filter((n) => /^fluyt-runtime-Setup-.*-x64\.exe$/.test(n))
  if (exes.length === 0) fail('no installer package in release/, run just build-runtime first')

  const expected = `fluyt-runtime-Setup-${pkg.version}-x64.exe`
  if (!exes.includes(expected)) fail(`no installer for version ${pkg.version}; release/ contains: ${exes.join(', ')}`)

  const file = join(release, expected)
  const bytes = readFileSync(file)
  if (bytes.subarray(0, 2).toString('latin1') !== 'MZ') fail(`${expected} is not a PE executable (missing MZ header)`)
  // The NSIS signature is not at the file head: measured in this artifact it sits at a ~100,000-byte offset, so scan the whole blob
  if (!bytes.includes('NullsoftInst')) fail(`${expected} carries no NSIS signature — it may not be an installer wizard at all`)

  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const sidecar = `${file}.sha256`
  writeFileSync(sidecar, `${sha256}  ${expected}\n`, 'utf8')

  // The main exe's name comes from productName (Fluyt Runtime) — the app shortcuts target exactly it, so pin it by name
  const unpacked = join(release, 'win-unpacked', 'Fluyt Runtime.exe')
  const unpackedDir = join(release, 'win-unpacked')
  const unpackedExe = existsSync(unpacked)
    ? unpacked
    : existsSync(unpackedDir)
      ? readdirSync(unpackedDir).find((n) => n.endsWith('.exe'))
      : null

  const sizeMb = (statSync(file).size / 1024 / 1024).toFixed(1)
  console.log(`✓ installer   release/${expected}  ${sizeMb} MB`)
  console.log(`✓ SHA256      ${sha256}`)
  console.log(`✓ sidecar     ${expected}.sha256`)
  console.log(`✓ portable    ${unpackedExe ? 'main exe present in win-unpacked' : 'win-unpacked lacks the main exe (does not affect setup.exe)'}`)

  /* ---------------- 5. Pure runtime resources + bundled Fluyt Shop payload ----------------
   *
   * apps live under ~/.fluyt/apps/<id>, never inside the runtime's resources/. The one
   * package exception is Fluyt Shop: the runtime installer carries the built Shop directory
   * next to the runtime as a first-install payload and moves it into apps\fluyt-shop (or
   * removes it when an existing Shop is kept). Any app inside resources/ is still a regression.
   */
  const appsDir = existsSync(unpackedDir) ? join(unpackedDir, 'resources', 'fluyt-apps') : null
  if (appsDir && existsSync(appsDir)) {
    fail('the runtime resources must not carry apps: resources/fluyt-apps exists')
  }

  // resources/ holds nothing beyond runtime's asar and NSIS's elevation helper
  if (existsSync(unpackedDir)) {
    const extra = readdirSync(join(unpackedDir, 'resources')).filter((n) => n !== 'app.asar' && n !== 'elevate.exe')
    if (extra.length > 0) fail(`resources/ contains things it must not: ${extra.join(', ')}`)
  }
  const shopManifest = join(unpackedDir, 'fluyt-shop', 'fluyt.json')
  if (!existsSync(shopManifest)) {
    fail('win-unpacked lacks the bundled Fluyt Shop payload (fluyt-shop/fluyt.json); build it before packaging')
  }
  console.log('✓ pure runtime  resources/ holds only app.asar and elevate.exe; Fluyt Shop payload bundled for first install')
} else if (process.platform === 'linux') {
  const debs = readdirSync(release).filter((n) => /^fluyt-runtime_.*_amd64\.deb$/.test(n))
  if (debs.length === 0) fail('no runtime .deb in release/, run just build-runtime first')
  const expected = debFileName(pkg.version)
  if (!debs.includes(expected)) fail(`no runtime package for version ${pkg.version}; release/ contains: ${debs.join(', ')}`)

  const file = join(release, expected)
  const bytes = readFileSync(file)
  if (bytes.subarray(0, 8).toString('latin1') !== '!<arch>\n') {
    fail(`${expected} is not a Debian package (missing ar header)`)
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const sidecar = `${file}.sha256`
  writeFileSync(sidecar, `${sha256}  ${expected}\n`, 'utf8')

  const dpkgDeb = (args) => {
    const res = spawnSync('dpkg-deb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (res.error) fail(`cannot run dpkg-deb: ${res.error.message}`)
    if (res.status !== 0) fail(`dpkg-deb ${args.join(' ')} failed: ${(res.stderr || res.stdout || '').trim()}`)
    return res.stdout
  }

  const packageName = dpkgDeb(['-f', file, 'Package']).trim()
  const packageVersion = dpkgDeb(['-f', file, 'Version']).trim()
  const architecture = dpkgDeb(['-f', file, 'Architecture']).trim()
  if (packageName !== 'fluyt-runtime') fail(`${expected} has package name "${packageName}", expected fluyt-runtime`)
  if (packageVersion !== debianVersion(pkg.version)) {
    fail(`${expected} has version "${packageVersion}", expected ${debianVersion(pkg.version)}`)
  }
  if (architecture !== 'amd64') fail(`${expected} has architecture "${architecture}", expected amd64`)

  const listing = dpkgDeb(['--contents', file])
  const names = listing
    .split(/\r?\n/)
    .map((line) => {
      const m = / \.\/(.+?)(?: -> .*)?$/.exec(line)
      return m ? m[1] : ''
    })
    .filter((name) => name !== '')
  const has = (path) => names.includes(path)
  const required = [
    'opt/fluyt/fluyt-runtime',
    'opt/fluyt/resources/app.asar',
    'usr/bin/fluyt-runtime',
    'usr/bin/fluyt-shop',
    'usr/share/fluyt/fluyt-shop/fluyt.json',
    'usr/share/applications/fluyt-fluyt-shop.desktop',
    'usr/share/icons/hicolor/256x256/apps/fluyt-runtime.png'
  ]
  for (const path of required) {
    if (!has(path)) fail(`${expected} does not contain ${path}`)
  }
  if (names.some((n) => n.includes('fluyt-apps'))) fail('the runtime package must not carry apps: fluyt-apps exists')
  if (names.some((n) => /(^|\/)install\.sh$/.test(n))) fail('the runtime package must not carry install.sh')
  if (names.some((n) => n === 'opt/fluyt/fluyt-shop' || n.startsWith('opt/fluyt/fluyt-shop/'))) {
    fail('the runtime payload must not carry apps: opt/fluyt/fluyt-shop exists')
  }
  const resourceTop = new Set(
    names
      .filter((n) => n.startsWith('opt/fluyt/resources/'))
      .map((n) => n.slice('opt/fluyt/resources/'.length).split('/')[0])
      .filter((n) => n !== '')
  )
  const extraResources = [...resourceTop].filter((n) => n !== 'app.asar')
  if (extraResources.length > 0) fail(`runtime resources contain things they must not: ${extraResources.join(', ')}`)

  const extracted = mkdtempSync(join(tmpdir(), 'fluyt-deb-verify-'))
  try {
    dpkgDeb(['-x', file, extracted])
    const runtimeLink = readlinkSync(join(extracted, 'usr', 'bin', 'fluyt-runtime'))
    if (runtimeLink !== '/opt/fluyt/fluyt-runtime') {
      fail(`${expected} /usr/bin/fluyt-runtime points at ${runtimeLink}, expected /opt/fluyt/fluyt-runtime`)
    }
    const desktop = readFileSync(join(extracted, 'usr', 'share', 'applications', 'fluyt-fluyt-shop.desktop'), 'utf8')
    if (!desktop.includes('Exec=/usr/bin/fluyt-shop')) fail(`${expected} desktop entry does not launch /usr/bin/fluyt-shop`)
    const wrapper = readFileSync(join(extracted, 'usr', 'bin', 'fluyt-shop'), 'utf8')
    if (!wrapper.includes('FLUYT_SHOP_SEED') || !wrapper.includes('/usr/share/fluyt/fluyt-shop')) {
      fail(`${expected} /usr/bin/fluyt-shop does not seed Shop from /usr/share/fluyt/fluyt-shop`)
    }
  } finally {
    rmSync(extracted, { recursive: true, force: true })
  }

  const sizeMb = (statSync(file).size / 1024 / 1024).toFixed(1)
  console.log(`✓ package     release/${expected}  ${sizeMb} MB`)
  console.log(`✓ SHA256      ${sha256}`)
  console.log(`✓ sidecar     ${expected}.sha256`)
  console.log(`✓ metadata    package fluyt-runtime ${packageVersion} (${architecture})`)
  console.log(`✓ contents    /opt/fluyt runtime + /usr/bin launchers + Shop seed + desktop entry; resources/app.asar only`)
} else {
  fail(`verify-installer does not support ${process.platform}`)
}

/* ---------------- 6. Side witness: no renderer target and no launcher channel in runtime's output ----------------
 *
 * The 0.5 runtime compiles main only (no preload, no renderer of its own — the app brings
 * its own). out/renderer must not exist, and the old launcher channel must not come back.
 */
const outDir = join(repo, 'src', 'runtime', 'out')
if (existsSync(join(outDir, 'renderer'))) fail("runtime's output still has out/renderer: runtime must not have its own render target")
if (existsSync(join(outDir, 'preload'))) fail("runtime's output still has out/preload: packages are standard Electron apps and bring their own preload")
const leaked = []
for (const side of ['main']) {
  const dir = join(outDir, side)
  if (!existsSync(dir)) continue
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const text = readFileSync(join(dir, name), 'utf8')
    if (text.includes('launcher:') || text.includes('fluytShell')) leaked.push(`${side}/${name}`)
  }
}
if (leaked.length > 0) fail(`runtime's output still carries the launcher face: ${leaked.join(', ')}`)
console.log('✓ output      no renderer/preload in out/, no launcher channel in main')

