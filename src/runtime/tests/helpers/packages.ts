import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { DEFAULT_ENTRY, MANIFEST_NAME, PACKAGE_BACKEND_ENTRY, PACKAGE_SUFFIX, WINDOWS_ICON_NAME } from '@airship/contract'
import { REAL_APPS, manifestOf } from './realApps'
import type { AppMeta } from '@airship/contract'

/**
 * The test-case package rig.
 *
 * Product code only runs packages handed over on the command line (the active package
 * table in `services/packageRegistry.ts`), so tests feed it the same way: the repo's
 * real manifests land verbatim as `<id>.airship` archives (manifest + entry html +
 * one icon + one assets entry) in the system temp directory; registering into the
 * table happens in `setup.ts` (each test file registers one by one via
 * registerPackageAt at startup).
 *
 * Two deliberate choices:
 *   1. **No fabricated manifest content**. Sizes, shared-area lists and platforms the
 *      tests read are exactly the ones in `app.ts` — change a manifest and these tests
 *      follow; "the vcp in the tests and the vcp in the product diverge" cannot happen.
 *   2. **No app code inside the archives**. The runtime's booklets pin the runtime's
 *      judgements; what an app actually looks like running belongs to `just shot`
 *      (which consumes the real artifacts from `just build-apps`).
 */

const ENTRY_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '  <head><meta charset="UTF-8"><title>用例包</title></head>',
  '  <body><div id="root"></div></body>',
  '</html>',
  ''
].join('\n')

/** The source image at the package root (PK-004 recognizes only icon.png): registration judgement never inspects bytes, so this PNG signature suffices */
const ICON_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * What the Windows shell icon at the package root (PK-036) looks like inside a test case.
 *
 * The shell does not participate in test cases, so the bytes here are deliberately short fakes:
 * the case pins "the copy on disk is byte-identical to the one in the package" (SH-034),
 * not what the icon depicts.
 */
const WINDOWS_ICON_BYTES = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0])

/**
 * Open a fresh package root every time; never reuse by pid.
 *
 * The previous version reused `airship-fixture-packages-${process.pid}` and relied on
 * `rmSync(force)` to clear the ground — on Windows a just-written archive is often held
 * briefly, and `force` swallowed the failure to delete, leaving an old-format stray
 * package (a directory-shaped `life.airship`) in place: the scan found zero apps and
 * said nothing. `mkdtempSync` (in `node:fs`, not `node:os`) hands out a new directory
 * each call, so this cannot happen.
 */
let fresh: string | null = null

export function packageFixtureRoot(): string {
  // Each test file gets its own module instance, so this means "one new directory per file":
  // never reused across runs (old archives would linger), never switched within one file
  // (setup and the cases must see the same root)
  if (fresh === null) fresh = mkdtempSync(join(tmpdir(), 'airship-packages-'))
  return fresh
}

/** Write every real manifest out as a package; returns the package root path */
export function writeFixturePackages(root = packageFixtureRoot()): string {
  for (const name of readdirSync(root)) rmSync(join(root, name), { recursive: true, force: true })
  for (const meta of REAL_APPS) installPackageAt(root, meta)
  return root
}

/**
 * Install one package into a package root: manifest, entry document, one icon (plus the
 * root's backend.js when a backend is explicitly asked for). Shape only — the manifest
 * is never altered: whatever it says is exactly what lands on disk.
 */
export function installPackageAt(root: string, meta: AppMeta & { id: string }, opts?: { backend?: boolean }): string {
  const entries: Record<string, string | Uint8Array> = {
    [MANIFEST_NAME]: `${JSON.stringify(manifestOf(meta), null, 2)}\n`,
    [DEFAULT_ENTRY]: ENTRY_HTML,
    'icon.png': ICON_PNG,
    [WINDOWS_ICON_NAME]: WINDOWS_ICON_BYTES,
    'assets/index.js': 'export default 1\n'
  }
  // What the backend entry looks like inside a fixture package: announce-ready + echo. The shell
  // process does not participate in test cases; real message behaviour is pinned by the fake
  // process in backend.test.ts. Here only the shape counts: "backend.js at the root means a
  // backend exists" (PK-040).
  if (opts?.backend) entries[PACKAGE_BACKEND_ENTRY] = BACKEND_STUB
  return writeArchive(join(root, `${meta.id}${PACKAGE_SUFFIX}`), entries)
}

/** What the backend entry looks like in a fixture package: a ready-announce script enough for registration and on-disk judgements */
export const BACKEND_STUB = 'process.parentPort.postMessage({ ready: true })\n'

/** Write one archive: entry name → content (string or bytes both fine) */
export function writeArchive(file: string, entries: Record<string, string | Uint8Array>): string {
  mkdirSync(dirname(file), { recursive: true })
  const packed: Record<string, Uint8Array> = {}
  for (const [name, value] of Object.entries(entries)) {
    packed[name] = typeof value === 'string' ? strToU8(value) : value
  }
  writeFileSync(file, zipSync(packed, { level: 6 }))
  return file
}

/** Hand-write a raw manifest into a package (for building "broken package" judgements: bypasses manifestOf's field backfill) */
export function installRawPackage(root: string, fileName: string, manifestText: string): string {
  return writeArchive(join(root, fileName), {
    [MANIFEST_NAME]: manifestText,
    [DEFAULT_ENTRY]: ENTRY_HTML,
    'icon.png': ICON_PNG
  })
}

/** Which archives currently sit in a package root (for judgements like "rename it and it is gone") */
export function packageArchivesIn(root: string): string[] {
  return readdirSync(root).filter((n) => n.endsWith(PACKAGE_SUFFIX) && statSync(join(root, n)).isFile())
}

/** Read one entry out of an archive (used when a test verifies package contents) */
export function readArchiveEntryText(file: string, name: string): string | null {
  const out = unzipSync(new Uint8Array(readFileSync(file)), { filter: (entry) => entry.name === name })
  return out[name] === undefined ? null : Buffer.from(out[name]).toString('utf8')
}
