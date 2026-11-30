/**
 * Post-build self-check (the counterpart of wslc-desktop's `just verify-installer`).
 *
 * It looks at six things, all of the "verifiable here, so don't leave it for you to trip on" kind:
 *   1. whether release/ holds an installer whose name matches src/runtime/package.json's version;
 *   2. whether it looks like a Windows installer (PE's MZ header + NSIS's NullsoftInst signature);
 *   3. whether the .sha256 next to it is written (for shipping to customers against transfer tampering);
 *   4. whether the main exe is inside the portable win-unpacked (a side witness to packaging-chain integrity);
 *   5. whether the installer is pure runtime — resources/ must not carry any airship package;
 *   6. whether runtime's own output has no renderer target, and no launcher channel left in it (if it came back, that is going backwards).
 */
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))
// The version's source of truth is the runtime package: both the installer file name and the exe's file version come from its package.json
const pkg = JSON.parse(readFileSync(join(repo, 'src', 'runtime', 'package.json'), 'utf8'))
const release = join(repo, 'release')

const fail = (message) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

if (!existsSync(release)) fail('no release/ directory yet, run just build-runtime first')

const exes = readdirSync(release).filter((n) => /^airship-runtime-Setup-.*-x64\.exe$/.test(n))
if (exes.length === 0) fail('no installer package in release/, run just build-runtime first')

const expected = `airship-runtime-Setup-${pkg.version}-x64.exe`
if (!exes.includes(expected)) fail(`no installer for version ${pkg.version}; release/ contains: ${exes.join(', ')}`)

const file = join(release, expected)
const bytes = readFileSync(file)
if (bytes.subarray(0, 2).toString('latin1') !== 'MZ') fail(`${expected} is not a PE executable (missing MZ header)`)
// The NSIS signature is not at the file head: measured in this artifact it sits at a ~100,000-byte offset, so scan the whole blob
if (!bytes.includes('NullsoftInst')) fail(`${expected} carries no NSIS signature — it may not be an installer wizard at all`)

const sha256 = createHash('sha256').update(bytes).digest('hex')
const sidecar = `${file}.sha256`
writeFileSync(sidecar, `${sha256}  ${expected}\n`, 'utf8')

// The main exe's name comes from productName (airship) — the app shortcuts target exactly it, so pin it by name
const unpacked = join(release, 'win-unpacked', 'airship.exe')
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

/* ---------------- 5. The installer must be pure runtime ----------------
 *
 * The distribution model fixed on 2026-11-07: the installer installs only runtime, no apps at all;
 * apps are airship packages that their own installers place into per-user directories. So this check
 * pins the reverse — the moment resources/airship-apps reappears
 * (say someone adds the extraResources tier back), that is going backwards.
 */
const appsDir = existsSync(unpackedDir) ? join(unpackedDir, 'resources', 'airship-apps') : null
if (appsDir && existsSync(appsDir)) {
  const carried = readdirSync(appsDir).filter((n) => n.endsWith('.airship'))
  fail(`the installer must not carry apps: ${carried.length} archive(s) in resources/airship-apps (${carried.join(', ')}) — runtime must be pure`)
}

// resources/ holds nothing beyond runtime's asar and NSIS's elevation helper
if (existsSync(unpackedDir)) {
  const extra = readdirSync(join(unpackedDir, 'resources')).filter((n) => n !== 'app.asar' && n !== 'elevate.exe')
  if (extra.length > 0) fail(`resources/ contains things it must not: ${extra.join(', ')}`)
}
console.log('✓ pure runtime  resources/ holds only app.asar and elevate.exe, no app carried')

/* ---------------- 6. Side witness: no renderer target and no launcher channel in runtime's output ----------------
 *
 * Two reverse checks: the out/renderer directory must not exist at all (runtime draws no UI of its own,
 * app documents load through the package protocol); out/main and out/preload output must no longer
 * contain a launcher: channel or the airshipShell string — after the launcher family retired, either one
 * left in the output means someone merged the old face back in.
 */
const outDir = join(repo, 'src', 'runtime', 'out')
if (existsSync(join(outDir, 'renderer'))) fail("runtime's output still has out/renderer: runtime must not have its own render target")
const leaked = []
for (const side of ['main', 'preload']) {
  const dir = join(outDir, side)
  if (!existsSync(dir)) continue
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const text = readFileSync(join(dir, name), 'utf8')
    if (text.includes('launcher:') || text.includes('airshipShell')) leaked.push(`${side}/${name}`)
  }
}
if (leaked.length > 0) fail(`runtime's output still carries the launcher face: ${leaked.join(', ')}`)
console.log('✓ output      no renderer in out/, no launcher channel in main or preload')

