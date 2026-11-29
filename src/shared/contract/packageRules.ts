import type { AppMeta } from './app.ts'
import { APP_ID_PATTERN, badAppId } from './app.ts'

/**
 * Shape rules for an airship package (contract: `src/apps/specs/package.md`).
 *
 * This file is the **only implementation**: the runtime calls it at registration
 * time and the packager (`@airship/cli`, with `code/pack-app.mjs` in this repo as a
 * thin adapter) calls it too. Both sides used to carry their own copy because Node
 * could not resolve the extensionless relative imports in this repo's TS, and tests
 * pinned the two copies equal; now contract compiles to plain JS in `dist/`, which is
 * what Node loads — "identical on both sides" went from a test promise to a structural
 * guarantee. Functions taking `at` prepend "location: " before the reason; the
 * packager passes an empty string and gets the bare message without that header.
 */

/** The archive fails the shape check: every reason listed, none swallowed */
export const packageRejected = (name: string, reasons: readonly string[]): string =>
  `This package cannot run: ${name}\n${reasons.map((r) => '  · ' + r).join('\n')}`

/** Suffix of the package directory name: `<id>` + this */
export const PACKAGE_SUFFIX = '.airship'

/** Manifest file name, at the package root */
export const MANIFEST_NAME = 'manifest.json'

/** The one package-format version the runtime recognizes */
export const SCHEMA_VERSION = 1

/** Default entry document name (used when the manifest omits `entry`) */
export const DEFAULT_ENTRY = 'index.html'

/** Icons stay a file convention and never enter the manifest; the source image is png only */
export const ICON_NAME = 'icon.png'
export const ICON_PATTERN = /^icon\.png$/

/**
 * Retired source-image formats (unsupported since 2026-11-26).
 *
 * When one appears at the package root or the app directory root it must be called
 * out, never silently ignored — otherwise "png only" is mentioned just once when the
 * icon is missing, while the author sees their own svg still sitting in the package
 * and assumes it works.
 */
export const RETIRED_ICON_PATTERN = /^icon\.(?:svg|jpe?g|jpeg|webp|gif|bmp)$/

/**
 * The Windows shell icon at the package root (PK-036).
 *
 * It is not a second icon: the shell (taskbar button, pinned taskbar tile) reads only
 * a `.ico` from disk — it ignores paths inside the archive and the source-image format.
 * The app author keeps this multi-size (16~256) ico in the app directory; it is copied
 * next to the source image into the build output and packed at the package root. The
 * packager only copies, never converts (missing means a loud failure, PK-039), and the
 * installer side only extracts, never converts.
 */
export const WINDOWS_ICON_NAME = 'icon.ico'

/**
 * Entry name of the backend program at the package root (a convention, not a manifest field).
 *
 * The source project keeps `src/backend.ts` or `src/backend.js`; the packaging pipeline
 * compiles it to `backend.js` at the package root by convention. The runtime starts a
 * process for it when the archive root has this entry, and does not when it is absent —
 * no declaration, no configuration. utilityProcess.fork needs a real file on disk, so the
 * packed copy must be compiled JS (`.ts` is compiled away during packaging).
 */
export const PACKAGE_BACKEND_ENTRY = 'backend.js'

/** Keys allowed in the package manifest */
export const ALLOWED_KEYS = [
  'id',
  'name',
  'description',
  'flush',
  'defaultWidth',
  'defaultHeight',
  'platforms',
  'schemaVersion',
  'sdkVersion',
  'entry'
] as const

/** Presentation fields explicitly rejected (same reasoning as AP-007) */
export const REJECTED_KEYS = ['iconPath', 'icon', 'order'] as const

/** Package manifest = app manifest + id (injected by the packager from package.json name, never written in app.ts) + the three package-format fields */
export interface PackageManifest extends AppMeta {
  /** Unique id; also its data dir name under `~/.airship/data/` */
  id: string
  schemaVersion: number
  sdkVersion: string
  entry?: string
}

/** Is this top-level directory name a package (staging and backup directories are not, see PK-007) */
export function isPackageDir(name: string): boolean {
  return name.endsWith(PACKAGE_SUFFIX)
}

/** Extract the id from a package directory name: `life.airship` → `life` */
export function idOfPackageDir(name: string): string {
  return name.slice(0, -PACKAGE_SUFFIX.length)
}

/** Which entry document this manifest loads */
export function entryOf(manifest: PackageManifest): string {
  return typeof manifest.entry === 'string' && manifest.entry !== '' ? manifest.entry : DEFAULT_ENTRY
}

/**
 * Rules for a package-relative path: no leading `/`, no `..` segment, no characters
 * carrying meaning in Windows names or URLs. The entry name is concatenated into
 * `airship://<id>/<entry>` and into a disk path — neither side tolerates an escape.
 */
export function isInsidePackagePath(value: string): boolean {
  if (value.startsWith('/') || value.startsWith('\\')) return false
  if (/[<>:"|?*%#]/.test(value)) return false
  return !value.split(/[\\/]/).includes('..')
}

/**
 * PK-001: the shape of the id. Returns the human-readable reason, or null when valid.
 *
 * Why only this character set is blocked: testing showed four things break when the id
 * goes into a URL segment or a Windows directory name — `#`/`?` truncate it, `%` makes
 * the validated value diverge from the one on disk, NTFS-illegal characters, and
 * whitespace; forcing lowercase also eliminates case-folding collisions. The message
 * text itself lives in `badAppId` (app.ts); this function only decides.
 */
export function idShapeProblem(id: unknown): string | null {
  if (typeof id !== 'string' || id === '') return 'The manifest has no id, or the id is not a string'
  return APP_ID_PATTERN.test(id) ? null : badAppId(id)
}

/**
 * Shape check for the package manifest. Returns a **list of human-readable reasons**;
 * an empty array means it passes.
 *
 * The general rules for manifest fields live in `manifestProblems()` (shared by app.ts
 * and the package manifest) and both sides call it at registration time; what is checked
 * here is the ring specific to the package format.
 */
export function packageManifestProblems(manifest: unknown, at = ''): string[] {
  const p = at ? `${at}: ` : ''
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return [`${p}The manifest must be a JSON object`]
  }
  const m = manifest as Record<string, unknown>
  const out: string[] = []

  const idProblem = idShapeProblem(m.id)
  if (idProblem) out.push(`${p}${idProblem}`)

  if (m.schemaVersion !== SCHEMA_VERSION) {
    out.push(
      `${p}manifest schemaVersion: only ${SCHEMA_VERSION} is recognized, got ${JSON.stringify(m.schemaVersion)} ` +
        `(if the package format is out of step with the runtime, align the runtime first instead of forcing the install)`
    )
  }
  if (typeof m.sdkVersion !== 'string' || m.sdkVersion.trim() === '') {
    out.push(`${p}the manifest has no sdkVersion: put the SDK version this package was built against, e.g. "1.0.0"`)
  }
  for (const key of ['name', 'description'] as const) {
    const v = m[key]
    if (typeof v !== 'string' || v.trim() === '') {
      out.push(`${p}manifest ${key} must be a non-empty string, got ${JSON.stringify(v)}`)
    }
  }
  if (m.entry !== undefined && typeof m.entry !== 'string') {
    out.push(
      `${p}manifest entry: omitting it means ${DEFAULT_ENTRY}; if present it must be a string, got ${JSON.stringify(m.entry)}`
    )
  }
  if (typeof m.entry === 'string' && m.entry !== '' && !isInsidePackagePath(m.entry)) {
    out.push(`${p}manifest entry must be a package-relative path, got ${JSON.stringify(m.entry)}`)
  }
  for (const key of ['defaultWidth', 'defaultHeight'] as const) {
    const v = m[key]
    if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v <= 0)) {
      out.push(`${p}manifest ${key} must be a positive integer of pixels, got ${JSON.stringify(v)}`)
    }
  }
  for (const key of REJECTED_KEYS) {
    if (key in m) {
      out.push(
        `${p}the manifest does not carry ${key}: the icon is the file at the package root ` +
          `(source ${ICON_NAME}, shell icon ${WINDOWS_ICON_NAME}), and display order is the runtime's sorting by name — neither is the app's to decide`
      )
    }
  }
  for (const key of Object.keys(m)) {
    if (!(ALLOWED_KEYS as readonly string[]).includes(key)) {
      out.push(`${p}the manifest has a key the runtime does not recognize: "${key}" (typo, or the package format is out of step with the runtime)`)
    }
  }
  return out
}

/**
 * The single source image at the package root (PK-004). Only the root is inspected:
 * only entry names without a slash count (assets/icon.png is the app's own asset).
 * A missing icon and a wrong format each get their own human-readable reason.
 *
 * The "more than one icon" rule retired together with the format narrowing: the source
 * image name is fixed to `icon.png`, so a second file with the same name cannot exist in
 * the same directory, and the old situation of an svg next to a png no longer occurs.
 */
export function rootIconName(entryNames: readonly string[]): { name?: string; error?: string } {
  const root = entryNames.filter((n) => !n.includes('/'))
  const stale = root.filter((n) => RETIRED_ICON_PATTERN.test(n))
  if (stale.length > 0) {
    return {
      error:
        `the package carries an unrecognized source-image format: ${stale.join(', ')} — the source image is ${ICON_NAME} only ` +
        `(${WINDOWS_ICON_NAME} is the shell icon, not a source image)`
    }
  }
  if (!root.some((n) => ICON_PATTERN.test(n))) {
    return { error: `the package is missing its icon ${ICON_NAME}: the root source image is that one png` }
  }
  return { name: ICON_NAME }
}

/**
 * Whether the files the manifest names exist in the package (PK-004, on-disk version):
 * the entry and the icon each get their own message.
 *
 * The packager feeds it the file names of the output directory, the registration side
 * feeds it the archive entry names — one rule set, so the two can never diverge.
 * The backend is not in this table: whether `backend.js` exists at the package root is a
 * convention — present means present — and the manifest cannot name it.
 */
export function packageLayoutProblems(manifest: PackageManifest, entryNames: readonly string[], at = ''): string[] {
  const p = at ? `${at}: ` : ''
  const out: string[] = []
  if (!entryNames.includes(entryOf(manifest))) {
    out.push(`${p}the package has no entry file ${entryOf(manifest)} (manifest entry names it at the package root)`)
  }
  const icon = rootIconName(entryNames)
  if (icon.error) out.push(`${p}${icon.error}`)
  return out
}

/** PK-006: references to scan for inside the entry html */
const REFERENCE_PATTERN = /(?:src|href)\s*=\s*["']([^"']+)["']/g

/** Prefixes that are allowed without needing to resolve inside the package */
const INLINE_PROTOCOLS = /^(data:|blob:)/i

/**
 * Every reference in the entry document must resolve inside the package; none may point
 * outside it (PK-006).
 *
 * The package must run offline on someone else's machine: external URLs, root-absolute
 * paths, and relative paths escaping the package root are each named; `data:` / `blob:`
 * and plain anchors are allowed.
 */
export function referenceProblems(html: string): string[] {
  const out: string[] = []
  for (const matched of html.matchAll(REFERENCE_PATTERN)) {
    const ref = matched[1]
    if (ref === undefined) continue
    const value = ref.trim()
    if (value === '' || value.startsWith('#')) continue
    if (INLINE_PROTOCOLS.test(value)) continue
    if (/^\/\//.test(value)) {
      out.push(`the entry document has a protocol-relative external reference ${value}: the package must carry everything and cannot depend on the network`)
      continue
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      out.push(`the entry document has an external reference ${value}: the package must carry everything and cannot depend on the network`)
      continue
    }
    if (value.startsWith('/')) {
      out.push(`the entry document has an absolute-path reference ${value}: it resolves against the drive, not the package — use a package-relative path`)
      continue
    }
    let depth = 0
    for (const segment of value.split('/')) {
      if (segment === '..') depth -= 1
      else if (segment !== '' && segment !== '.') depth += 1
      if (depth < 0) break
    }
    if (depth < 0) {
      out.push(`the entry document has a reference escaping the package root ${value}: package files may only reference each other inside the package`)
    }
  }
  return out
}
