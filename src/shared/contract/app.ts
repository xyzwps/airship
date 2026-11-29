import type { PlatformId } from './protocol.ts'

/**
 * The pure-data half of an app manifest: `AppMeta` and `APP_ID_PATTERN`.
 * Kept in its own component-free file because the main process reads it for
 * package layout. Conventions for other files (entry document, icons) live in
 * docs/apps/files.md.
 */

/**
 * The one and only shape of an app id — packing, registration, CLI and the
 * scaffold all import this single check. app.ts does NOT declare the id: its
 * only source is the project's package.json name (in this repo: the directory
 * name under src/apps), injected by packing into manifest.json. The id doubles
 * as the archive name (`<id>.airship`), the data dir (`~/.airship/data/<id>`),
 * the URL segment (`airship://<id>/…`) and a token in `relaunchCommand`,
 * which rules out: `#` / `?` (silently truncate the URL), `%` (validated
 * string diverges from the decoded dir name), `: < > " | * / \` (illegal in
 * Windows dir names) and whitespace (invalid URL segment). Lowercase avoids
 * case-folded collisions. Display names are unrestricted — that is what
 * `name` is for.
 */
export const APP_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

export interface AppMeta {
  /** Display name shown in the UI */
  name: string
  /** One sentence on what the app does */
  description: string
  /** Drop the runtime's default content padding (apps that control their own layout) */
  flush?: boolean
  /**
   * Window size; omit either field to take the runtime default (1100×740).
   * Layout is the app's own fact, not a runtime guess. The runtime persists
   * no window state, so edits here take effect immediately
   * (see src/runtime/specs/runtime.md SH-015 / SH-016 / SH-018).
   */
  defaultWidth?: number
  defaultHeight?: number
  /**
   * Platforms where the app works; omitted = all platforms.
   * The runtime refuses to open a window otherwise (wording: `platformIssue`
   * in this file).
   */
  platforms?: PlatformId[]
}

/**
 * Shown when an id fails APP_ID_PATTERN (the check above). code/pack-app.mjs
 * carries one copy of the same sentence; src/apps/tests/package.test.ts pins
 * the two equal.
 */
export const badAppId = (id: string): string =>
  `id "${id}" has a bad shape: 1 to 32 characters, starting with a lowercase letter, then lowercase letters, digits and hyphens only ` +
  `(the id doubles as the package dir name, the data dir name and a segment of the airship:// URL — all three are strict about characters; ` +
  `the display name goes in the name field, which is unrestricted)`

/** The app cannot run on this platform (per the manifest's platforms field) */
export const platformUnsupported = (name: string, reason: string): string =>
  `${name} cannot run on this machine: ${reason}`

/**
 * Check a manifest's platforms declaration: a human-readable reason when the
 * app cannot run here, null when it can. A pure function — registration,
 * window opening and the test double all ask it the same question, so one
 * declaration can never be read as two different refusals.
 */
export function platformIssue(meta: Pick<AppMeta, 'name' | 'platforms'>, current: PlatformId | 'unknown'): string | null {
  const wanted = meta.platforms
  if (!wanted || wanted.length === 0) return null
  if ((wanted as string[]).includes(current)) return null
  return `It is only available on ${wanted.join(' / ')}; this machine is ${current}`
}
