/**
 * Shape rules for the fluyt tap (0.5 model).
 *
 * The tap is a git repository holding `apps.json` (an array of app entries),
 * `runtime.json` (the runtime release entry) and `icons/<id>.ico` files.
 * The publisher (release tooling) and the consumer (the shop app) call the same
 * functions here — one implementation of "what a tap entry looks like".
 */

import { APP_ID_PATTERN, PLATFORM_IDS, badAppId, isInsideAppPath, type PackageManifest, type PlatformId } from './packageRules.ts'

/** Tap-repo root files (paths relative to the tap repository root) */
export const TAP_APPS_FILE = 'apps.json'
export const TAP_RUNTIME_FILE = 'runtime.json'

export interface TapAsset {
  /** HTTPS URL of the release asset (GitHub Release download link) */
  url: string
  /** Lowercase hex SHA-256 of the asset bytes */
  sha256: string
  /** Asset size in bytes */
  size: number
}

export interface TapAppEntry extends TapAsset {
  id: string
  name: string
  description?: string
  version: string
  platforms?: PlatformId[]
  /** Tap-repo-relative icon path (`icons/<id>.ico`); omitted when the app has no icon */
  icon?: string
}

export interface TapRuntimeEntry {
  version: string
  /** Per-platform runtime artifacts; a platform without an asset is not served there */
  assets: Partial<Record<PlatformId, TapAsset>>
}

const APP_ENTRY_KEYS = ['id', 'name', 'description', 'version', 'platforms', 'icon', 'url', 'sha256', 'size'] as const
const RUNTIME_ENTRY_KEYS = ['version', 'assets'] as const

const SHA256_PATTERN = /^[0-9a-f]{64}$/

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== ''
}

function isHttpUrl(v: unknown): v is string {
  return typeof v === 'string' && /^https?:\/\/[^\s]+$/i.test(v)
}

function unknownKeys(m: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(m).filter((k) => !allowed.includes(k))
}

function assetProblems(m: Record<string, unknown>, p: string): string[] {
  const out: string[] = []
  if (!isHttpUrl(m.url)) out.push(`${p}url must be an absolute http(s) URL`)
  if (typeof m.sha256 !== 'string' || !SHA256_PATTERN.test(m.sha256)) {
    out.push(`${p}sha256 must be 64 lowercase hex characters`)
  }
  if (typeof m.size !== 'number' || !Number.isInteger(m.size) || m.size <= 0) {
    out.push(`${p}size must be a positive integer (bytes)`)
  }
  return out
}

function appEntryProblems(entry: unknown, p: string): string[] {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return [`${p}the entry must be a JSON object`]
  }
  const m = entry as Record<string, unknown>
  const out: string[] = []

  const unknown = unknownKeys(m, APP_ENTRY_KEYS)
  if (unknown.length > 0) {
    out.push(`${p}unknown entry field(s): ${unknown.join(', ')} (allowed: ${APP_ENTRY_KEYS.join(', ')})`)
  }
  if (!nonEmptyString(m.id)) {
    out.push(`${p}no id, or the id is not a string`)
  } else if (!APP_ID_PATTERN.test(m.id)) {
    out.push(`${p}${badAppId(m.id)}`)
  }
  if (!nonEmptyString(m.name)) out.push(`${p}no name`)
  if (!nonEmptyString(m.version)) out.push(`${p}no version`)
  if (m.description !== undefined && typeof m.description !== 'string') {
    out.push(`${p}description must be a string`)
  }
  if (m.platforms !== undefined) {
    if (!Array.isArray(m.platforms)) {
      out.push(`${p}platforms must be an array of ${PLATFORM_IDS.join(' / ')}`)
    } else {
      const bad = m.platforms.filter((x) => typeof x !== 'string' || !(PLATFORM_IDS as readonly string[]).includes(x))
      if (bad.length > 0) {
        out.push(
          `${p}platforms contains unknown entries: ${bad.map((b) => JSON.stringify(b)).join(', ')} (allowed: ${PLATFORM_IDS.join(', ')})`
        )
      }
    }
  }
  if (m.icon !== undefined) {
    if (!nonEmptyString(m.icon) || !isInsideAppPath(m.icon)) {
      out.push(`${p}icon must be a path inside the tap repository`)
    }
  }
  out.push(...assetProblems(m, p))
  return out
}

/** Shape check for the tap repo's `apps.json` (an array of app entries, unique ids) */
export function tapAppsProblems(apps: unknown): string[] {
  if (!Array.isArray(apps)) return [`${TAP_APPS_FILE} must be a JSON array of app entries`]
  const out: string[] = []
  const seen = new Map<string, number>()
  apps.forEach((entry, i) => {
    const p = `${TAP_APPS_FILE}[${i}]: `
    out.push(...appEntryProblems(entry, p))
    const id = (entry as Record<string, unknown> | null)?.id
    if (typeof id === 'string' && id !== '') {
      const first = seen.get(id)
      if (first !== undefined) out.push(`${p}duplicate id "${id}" (first at index ${first})`)
      else seen.set(id, i)
    }
  })
  return out
}

/** Shape check for the tap repo's `runtime.json` */
export function tapRuntimeProblems(runtime: unknown): string[] {
  const p = `${TAP_RUNTIME_FILE}: `
  if (typeof runtime !== 'object' || runtime === null || Array.isArray(runtime)) {
    return [`${p}must be a JSON object`]
  }
  const m = runtime as Record<string, unknown>
  const out: string[] = []
  const unknown = unknownKeys(m, RUNTIME_ENTRY_KEYS)
  if (unknown.length > 0) {
    out.push(`${p}unknown entry field(s): ${unknown.join(', ')} (allowed: ${RUNTIME_ENTRY_KEYS.join(', ')})`)
  }
  if (!nonEmptyString(m.version)) out.push(`${p}no version`)
  if (typeof m.assets !== 'object' || m.assets === null || Array.isArray(m.assets)) {
    out.push(`${p}assets must be an object keyed by platform (${PLATFORM_IDS.join(', ')})`)
    return out
  }
  const assets = m.assets as Record<string, unknown>
  const keys = Object.keys(assets)
  const badPlatforms = keys.filter((k) => !(PLATFORM_IDS as readonly string[]).includes(k))
  if (badPlatforms.length > 0) {
    out.push(
      `${p}assets contains unknown platform(s): ${badPlatforms.join(', ')} (allowed: ${PLATFORM_IDS.join(', ')})`
    )
  }
  const known = keys.filter((k) => (PLATFORM_IDS as readonly string[]).includes(k))
  if (known.length === 0) {
    out.push(`${p}assets must contain at least one platform asset (${PLATFORM_IDS.join(' / ')})`)
  }
  for (const platform of known) {
    const asset = assets[platform]
    if (typeof asset !== 'object' || asset === null || Array.isArray(asset)) {
      out.push(`${p}assets.${platform}: must be a JSON object`)
      continue
    }
    const a = asset as Record<string, unknown>
    const extra = unknownKeys(a, ['url', 'sha256', 'size'])
    if (extra.length > 0) {
      out.push(`${p}assets.${platform}: unknown field(s): ${extra.join(', ')} (allowed: url, sha256, size)`)
    }
    out.push(...assetProblems(a, `${p}assets.${platform}: `))
  }
  return out
}

/** The runtime artifact for one platform, or null when the tap does not serve that platform */
export function runtimeAssetFor(entry: TapRuntimeEntry, platform: PlatformId): TapAsset | null {
  return entry.assets?.[platform] ?? null
}

/** The downloaded app directory vs its tap entry: id, version and platforms must agree */
export function tapEntryMatchProblems(manifest: PackageManifest, entry: TapAppEntry): string[] {
  const out: string[] = []
  if (manifest.id !== entry.id) {
    out.push(`downloaded app id is "${manifest.id}", but the tap entry says "${entry.id}"`)
  }
  if (manifest.version !== entry.version) {
    out.push(`downloaded app version is "${manifest.version}", but the tap entry says "${entry.version}"`)
  }
  const a = [...(manifest.platforms ?? [])].sort().join(',')
  const b = [...(entry.platforms ?? [])].sort().join(',')
  if (a !== b) {
    out.push(
      `downloaded app platforms are [${a}], but the tap entry says [${b}]`
    )
  }
  return out
}

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function parseVersion(v: string): { core: [number, number, number]; pre: string[] } | null {
  const m = VERSION_PATTERN.exec(v)
  if (!m) return null
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

/**
 * Semver precedence comparison (build metadata ignored; prerelease < release).
 * Returns <0, 0, >0, or null when either side is not a version this function understands.
 */
export function compareVersions(a: string, b: string): number | null {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  if (!va || !vb) return null
  for (let i = 0; i < 3; i++) {
    const x = va.core[i]!
    const y = vb.core[i]!
    if (x !== y) return x < y ? -1 : 1
  }
  if (va.pre.length === 0 && vb.pre.length === 0) return 0
  if (va.pre.length === 0) return 1
  if (vb.pre.length === 0) return -1
  const n = Math.min(va.pre.length, vb.pre.length)
  for (let i = 0; i < n; i++) {
    const x = va.pre[i]!
    const y = vb.pre[i]!
    if (x === y) continue
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1
    if (xn !== yn) return xn ? -1 : 1
    return x < y ? -1 : 1
  }
  if (va.pre.length === vb.pre.length) return 0
  return va.pre.length < vb.pre.length ? -1 : 1
}
