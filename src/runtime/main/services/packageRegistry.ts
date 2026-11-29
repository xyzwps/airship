import { basename, join } from 'node:path'
import { manifestProblems } from '@airship/contract'
import {
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  entryOf,
  packageLayoutProblems,
  packageManifestProblems,
  rootIconName,
  type PackageManifest
} from '@airship/contract'
import { sameIdDifferentArchive } from '../messages'
import type { AppMeta } from '@airship/contract'
import type { PlatformId } from '@airship/contract'
import { platformIssue } from '@airship/contract'
import { archiveEntryNames, readArchiveText } from './packageArchive'

/**
 * Runtime package registry — **this table holds only the packages this process is running**.
 *
 * The runtime never scans disk to discover apps: packages are handed over on the
 * command line (`airship.exe <id>.airship`; shortcuts and second-instance forwarding
 * take the same route) — register one, open one window. The table is gone when the
 * process exits; the next run's argv decides which packages load.
 *
 * One package is **one archive file** `<id>.airship` (a zip with a new extension)
 * containing the app artifacts plus `manifest.json`. Reads go through
 * `packageArchive.ts`: only the needed entry is decompressed, never the whole archive.
 *
 * Two rules (contracts in `src/apps/specs/package.md` and `src/runtime/specs/runtime.md`):
 *   1. A manifest that fails validation never enters the table; every reason is spelled
 *      out (validateArchive shares the pack-time judge — the same set of predicates).
 *   2. One id accepts one archive: re-pointing the same path means focus; pointing a
 *      different path is refused, naming both locations — no replacement, because the
 *      old window's document is still served by the old archive and swapping it pulls
 *      the ground out from under it.
 */

/** Manifest shape as read by the registry: AppMeta carries no id; the id is injected into the package manifest at pack time */
export type RegisteredMeta = AppMeta & { id: string }

export interface InstalledPackage {
  /** The runtime side only looks at the app's own facts (id is the one exception: the data directory and the scheme segment both depend on it) */
  meta: RegisteredMeta
  /** The package manifest verbatim (schemaVersion / sdkVersion / entry included) */
  manifest: PackageManifest
  /** Absolute path of the archive file: `…/<id>.airship` */
  archive: string
  /** Entry document URL: `airship://<id>/<entry>` */
  entryUrl: string
  /** Icon URL: `airship://<id>/<icon entry name>`; null when the archive root has more than one icon or none */
  iconUrl: string | null
}

/**
 * Validity check for one archive — manifest shape plus the contents it must carry
 * (entry file, icon, backend entry).
 *
 * Every predicate comes from the contract layer — the pack side calls the same
 * functions (`packageManifestProblems` / `packageLayoutProblems`), so a "installs
 * fine, fails packing" split is structurally impossible. The position-prefixed
 * variant is what registration reads aloud: `at` is the manifest's location inside
 * the archive, `archive` is the package itself.
 */
function packageProblemsAt(
  archive: string,
  dirId: string,
  manifest: PackageManifest,
  entryNames: string[] | null,
  namesError: string | null
): { problems: string[]; iconName?: string } {
  const at = join(archive, MANIFEST_NAME)
  const out = [
    ...packageManifestProblems(manifest, at),
    // Same manifest rules as pack time: tool table, platform names, sizes, id shape and duplicates
    ...manifestProblems(at, manifest, [])
  ]
  if (namesError) {
    out.push(`${archive}: the archive cannot be read: ${namesError}`)
  } else if (entryNames) {
    out.push(...packageLayoutProblems(manifest, entryNames, archive))
  }
  // Both manifest rule sets may state the same line (the id-shape kind); one is enough in the diagnostics
  const problems = [...new Set(out)]
  const icon = entryNames ? rootIconName(entryNames) : undefined
  return { problems, iconName: icon?.name }
}

/**
 * Read one archive and judge its validity — **the direct-run path and the installer
 * share this single set of predicates**.
 *
 * Any entry point that re-implements its own validation invites a "runs when installed,
 * rejected on direct run" split. An empty `problems` means valid; when invalid the
 * `manifest` may not even have been parsed — callers should look at problems only.
 */
export function validateArchive(archive: string): {
  manifest?: PackageManifest
  iconName?: string
  problems: string[]
} {
  const fileName = basename(archive)
  const dirId = fileName.endsWith(PACKAGE_SUFFIX) ? fileName.slice(0, -PACKAGE_SUFFIX.length) : fileName

  let text: string | null
  try {
    text = readArchiveText(archive, MANIFEST_NAME)
  } catch (e) {
    return { problems: [`${archive}: the archive cannot be read: ${e instanceof Error ? e.message : String(e)}`] }
  }
  if (text === null) return { problems: [`${archive}: missing ${MANIFEST_NAME}`] }

  let manifest: PackageManifest
  try {
    manifest = JSON.parse(text) as PackageManifest
  } catch (e) {
    return {
      problems: [
        `${join(archive, MANIFEST_NAME)} failed to parse: ${e instanceof Error ? e.message : String(e)}`
      ]
    }
  }

  // The central directory is listed once: layout checks and the icon name both come from this entry table
  let entryNames: string[] | null = null
  let namesError: string | null = null
  try {
    entryNames = archiveEntryNames(archive)
  } catch (e) {
    namesError = e instanceof Error ? e.message : String(e)
  }

  const checked = packageProblemsAt(archive, dirId, manifest, entryNames, namesError)
  return checked.problems.length > 0
    ? { problems: checked.problems }
    : { manifest, iconName: checked.iconName, problems: [] }
}

/* ---------------- The live one: packages handed over on the command line ---------------- */

const byId = new Map<string, InstalledPackage>()

/**
 * Register one archive from the command line. Validation runs through
 * validateArchive — a pointed-to package is never judged more leniently.
 *
 * Same id, same archive: returns the entry already in the table (the caller focuses
 * the window based on that); same id, different archive: refused, and problems
 * carries the sameIdDifferentArchive sentence verbatim.
 */
export function registerPackageAt(archive: string): { pkg?: InstalledPackage; problems: string[] } {
  const checked = validateArchive(archive)
  const manifest = checked.manifest
  if (!manifest || checked.problems.length > 0) return { problems: checked.problems }

  const holder = byId.get(manifest.id)
  if (holder) {
    if (holder.archive === archive) return { pkg: holder, problems: [] }
    return { problems: [sameIdDifferentArchive(manifest.id, holder.archive, archive)] }
  }

  const pkg: InstalledPackage = {
    meta: manifest,
    manifest,
    archive,
    entryUrl: `airship://${manifest.id}/${entryOf(manifest)}`,
    // The icon name was read once by validateArchive — do not re-unzip the central directory for the same archive
    iconUrl: checked.iconName ? `airship://${manifest.id}/${checked.iconName}` : null
  }
  byId.set(manifest.id, pkg)
  return { pkg, problems: [] }
}

/** The packages this process is running, in registration order */
export function registeredPackages(): InstalledPackage[] {
  return [...byId.values()]
}

/** Look up a package by id (archive path, entry URL, icon URL all live in the returned record) */
export function packageFor(id: string): InstalledPackage | null {
  return byId.get(id) ?? null
}

/* ---------------- Reads: ask nothing but this table ---------------- */

export function appIds(): string[] {
  return [...byId.keys()]
}

/** Metadata sorted by display name; the order is a runtime presentation decision, never declared by the app itself */
export function appsInOrder(): RegisteredMeta[] {
  return [...byId.values()].map((p) => p.meta).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
}

export function isKnownApp(value: unknown): value is string {
  return typeof value === 'string' && byId.has(value)
}

export function unavailableReason(app: string, platform: PlatformId | 'unknown'): string | null {
  const meta = byId.get(app)?.meta
  return meta ? platformIssue(meta, platform) : null
}

export function availableOn(app: string, platform: PlatformId | 'unknown'): boolean {
  return unavailableReason(app, platform) === null
}

/** Apps usable on the current platform, sorted by display name (the screenshot harness opens windows in exactly this order) */
export function appsAvailableOn(platform: PlatformId | 'unknown'): RegisteredMeta[] {
  return registeredPackages()
    .filter((p) => availableOn(p.meta.id, platform))
    .map((p) => p.meta)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
}

/** Test harness: wipe process-level state so the next test case starts from an empty table */
export function resetRegistry(): void {
  byId.clear()
}