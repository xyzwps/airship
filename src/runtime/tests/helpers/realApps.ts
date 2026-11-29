import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifestProblems } from '@airship/contract'
import { ICON_PATTERN, RETIRED_ICON_PATTERN, entryOf, packageManifestProblems, DEFAULT_ENTRY } from '@airship/contract'
import type { AppMeta } from '@airship/contract'

/**
 * The test side's "apps as source" — a leg **separate from** the runtime's
 * active package table.
 *
 * Product code no longer holds an app roster (the runtime only registers
 * packages handed in by argv, see `services/packageRegistry.ts`). But the tests
 * still need the repo's real manifests for three things that "the archives
 * argv points at" cannot provide:
 *
 *   1. cross-check that the packaged output and the source manifests are the
 *      same set (a package and its `app.ts` must not diverge);
 *   2. scan each app's sources to verify it never imports runtime
 *      implementation (AP-013);
 *   3. project the real manifests into package manifests for the registration
 *      harness, constructing "which packages run in this process" (see setup.ts).
 *
 * This glob may only live here: **a glob over app directories reappearing in
 * product code would be walking back**.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const APPS_DIR = join(SRC, 'apps')
const manifests = import.meta.glob<{ app: AppMeta }>('../../../apps/*/app.ts', { eager: true })

/**
 * The repo's app manifests, sorted by id.
 *
 * The id is injected from **the directory name** — the packaging pipeline
 * (`code/build-apps.mjs` and `src/cli/lib/manifest.mjs`) recognizes the same
 * rule: `app.ts` writes no id; the single source of truth is the project's
 * `package.json` name (here, the directory name). The harness adds that step so
 * the projected manifest has the same shape as the `manifest.json` the
 * packaging step lands on disk.
 */
export const REAL_APPS: (AppMeta & { id: string })[] = Object.entries(manifests)
  .map(([file, m]) => ({ ...m.app, id: basename(dirname(file)) }))
  .sort((a, b) => a.id.localeCompare(b.id))

export const REAL_APP_IDS: string[] = REAL_APPS.map((m) => m.id).sort()

/** An app's source directory: src/apps/<id> */
export function appSourceDir(id: string): string {
  return join(APPS_DIR, id)
}

/** All .ts/.tsx sources under that app directory (for the tests that scan import direction) */
export function appSources(id: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(appSourceDir(id))) {
    const p = join(appSourceDir(id), name)
    if (statSync(p).isDirectory()) continue
    if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

export function readSource(file: string): string {
  return readFileSync(file, 'utf8')
}

/**
 * Which source files an app must have.
 *
 * Same conventions as the package format: manifest `app.ts` + entry document
 * `index.html` + entry script `main.tsx` + one icon. A missing piece fails the
 * packaging step (`code/pack-app.mjs`); this gives the tests the same judgment.
 */
export function appSourceProblems(id: string): string[] {
  const dir = appSourceDir(id)
  const out: string[] = []
  const names = readdirSync(dir)
  for (const need of ['app.ts', 'index.html', 'main.tsx']) {
    if (!names.includes(need)) out.push(`src/apps/${id} is missing ${need}`)
  }
  const icons = names.filter((n) => ICON_PATTERN.test(n))
  const stale = names.filter((n) => RETIRED_ICON_PATTERN.test(n))
  if (icons.length !== 1) {
    out.push(`src/apps/${id} should have exactly one source image icon.png, found ${icons.length}: ${icons.join(', ')}`)
  }
  if (stale.length > 0) {
    out.push(`src/apps/${id} keeps retired source-image formats at the root: ${stale.join(', ')} (only icon.png is recognized)`)
  }
  return out
}

/** Project a source manifest into a package manifest (adds the id injected at packaging plus the three package-format fields) */
export function manifestOf(meta: AppMeta & { id: string }, sdkVersion = '0.0.0-test'): Record<string, unknown> {
  return { ...meta, schemaVersion: 1, sdkVersion, entry: DEFAULT_ENTRY }
}

/** The projection goes through the same judgment as the packager and the runtime side; this is the tests' entry point for asserting "zero problems" */
export function manifestProblemsOf(meta: AppMeta & { id: string }): string[] {
  const projected = manifestOf(meta) as unknown as AppMeta & { id: string }
  return [
    ...packageManifestProblems(projected, `src/apps/${meta.id}/app.ts`),
    ...manifestProblems(`src/apps/${meta.id}/app.ts`, projected, [])
  ]
}

export { entryOf }
