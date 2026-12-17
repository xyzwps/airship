/**
 * Shape rules for an airship package (0.5 model).
 *
 * An airship app is a standard Electron app: the package is a zip of a runnable app
 * directory (the thing `electron <dir>` launches) plus one small `airship.json` at the
 * archive root. The packer and the runtime both call the same functions here — there is
 * one implementation of "what a package looks like", never two copies pinned by tests.
 */

/** Archive file suffix: `<id>` + this */
export const PACKAGE_SUFFIX = '.airship'

/** Archive-root manifest projected by the packer (never written by the app itself) */
export const MANIFEST_NAME = 'airship.json'

/** The one package-format version the runtime recognizes */
export const SCHEMA_VERSION = 1

/** Optional multi-size Windows shell icon at the app directory / archive root (taskbar / shortcut) */
export const WINDOWS_ICON_NAME = 'icon.ico'

/** The one and only shape of an app id; it is the app's package.json name */
export const APP_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

/** Running platform names in the manifest (UI language, not Node's win32/darwin/linux) */
export const PLATFORM_IDS = ['windows', 'macos', 'linux'] as const
export type PlatformId = (typeof PLATFORM_IDS)[number]

/** Node's process.platform → manifest platform name; unrecognized values are 'unknown' */
export function platformIdOf(nodePlatform: string): PlatformId | 'unknown' {
  if (nodePlatform === 'win32') return 'windows'
  if (nodePlatform === 'darwin') return 'macos'
  if (nodePlatform === 'linux') return 'linux'
  return 'unknown'
}

export interface PackageManifest {
  schemaVersion: typeof SCHEMA_VERSION
  id: string
  name: string
  version: string
  platforms?: PlatformId[]
}

export const ALLOWED_KEYS = ['schemaVersion', 'id', 'name', 'version', 'platforms'] as const

/** Shown when the app id (package.json name) fails the shape check */
export const badAppId = (id: string): string =>
  `package.json name "${id}" cannot be the app id: 1 to 32 characters, starting with a lowercase letter, then lowercase letters, digits and hyphens only ` +
  `(the id doubles as the archive name, the data directory name and the taskbar identity)`

/** The package fails the shape check: every reason listed, none swallowed */
export const packageRejected = (name: string, reasons: readonly string[]): string =>
  `This package cannot run: ${name}\n${reasons.map((r) => '  · ' + r).join('\n')}`

/**
 * Is this a path inside the package? No leading slash, no `..` segment, none of the
 * characters that carry meaning in Windows names or URLs. The archive is extracted onto
 * disk under a per-app directory — an escaping entry must be refused, never written.
 */
export function isInsidePackagePath(value: string): boolean {
  if (value === '' || value.startsWith('/') || value.startsWith('\\')) return false
  if (/[<>:"|?*%#]/.test(value)) return false
  return !value.split(/[\\/]/).includes('..')
}

/** Normalize a package.json `main` style relative path for entry-table lookup */
export function normalizeEntryPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '')
}

/** A human-readable reason when the app cannot run on the current platform, null when it can */
export function platformIssue(
  meta: Pick<PackageManifest, 'name' | 'platforms'>,
  current: PlatformId | 'unknown'
): string | null {
  const wanted = meta.platforms
  if (!wanted || wanted.length === 0) return null
  if ((wanted as string[]).includes(current)) return null
  return `${meta.name} cannot run on this machine: it is only available on ${wanted.join(' / ')}; this machine is ${current}`
}

/** Shape check for the archive manifest (what the runtime reads at launch) */
export function manifestProblems(manifest: unknown, at = ''): string[] {
  const p = at ? `${at}: ` : ''
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return [`${p}the manifest must be a JSON object`]
  }
  const m = manifest as Record<string, unknown>
  const out: string[] = []

  const unknown = Object.keys(m).filter((k) => !(ALLOWED_KEYS as readonly string[]).includes(k))
  if (unknown.length > 0) {
    out.push(`${p}unknown manifest field(s): ${unknown.join(', ')} (allowed: ${ALLOWED_KEYS.join(', ')})`)
  }
  if (m.schemaVersion !== SCHEMA_VERSION) {
    out.push(
      `${p}manifest schemaVersion: only ${SCHEMA_VERSION} is recognized, got ${JSON.stringify(m.schemaVersion)} ` +
        `(repack the app with a matching packer instead of forcing the package)`
    )
  }
  if (typeof m.id !== 'string' || m.id === '') {
    out.push(`${p}the manifest has no id, or the id is not a string`)
  } else if (!APP_ID_PATTERN.test(m.id)) {
    out.push(`${p}${badAppId(m.id)}`)
  }
  if (typeof m.name !== 'string' || m.name.trim() === '') out.push(`${p}the manifest has no name`)
  if (typeof m.version !== 'string' || m.version.trim() === '') out.push(`${p}the manifest has no version`)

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
  return out
}

export interface SourceAppResult {
  manifest: PackageManifest | null
  /** Normalized `main` entry path (package-relative, forward slashes) */
  main: string | null
  problems: string[]
}

/**
 * Shape check for the packer's input: a runnable Electron app directory.
 *
 * Facts come from the app's own `package.json`: id = `name`, display name = `productName`
 * (fallback `name`), version = `version`, entry = `main` (default `index.js`). The only
 * airship-specific input is an optional `airship.json` in the app directory carrying
 * `platforms`; the archive-root manifest is projected from both by the packer.
 */
export function sourceAppProblems(input: {
  packageJson: unknown
  airshipJson?: unknown
  entries?: readonly string[]
}): SourceAppResult {
  const problems: string[] = []
  const pkg = input.packageJson
  if (typeof pkg !== 'object' || pkg === null || Array.isArray(pkg)) {
    return { manifest: null, main: null, problems: ['package.json must be a JSON object'] }
  }
  const p = pkg as Record<string, unknown>

  let id: string | null = null
  if (typeof p.name !== 'string' || p.name === '') {
    problems.push('package.json has no name: the app id is exactly that')
  } else if (!APP_ID_PATTERN.test(p.name)) {
    problems.push(badAppId(p.name))
  } else {
    id = p.name
  }

  const displayName =
    typeof p.productName === 'string' && p.productName.trim() !== ''
      ? p.productName
      : typeof p.name === 'string' && p.name !== ''
        ? p.name
        : null

  let version: string | null = null
  if (typeof p.version !== 'string' || p.version.trim() === '') {
    problems.push('package.json has no version')
  } else {
    version = p.version
  }

  const rawMain = typeof p.main === 'string' && p.main.trim() !== '' ? p.main : 'index.js'
  const main = normalizeEntryPath(rawMain)
  if (!isInsidePackagePath(main)) {
    problems.push(`package.json main "${rawMain}" is not a path inside the app directory`)
  } else if (input.entries && !input.entries.includes(main)) {
    problems.push(`package.json main "${rawMain}" points at ${main}, which is not in the app directory`)
  }

  let platforms: PlatformId[] | undefined
  if (input.airshipJson !== undefined) {
    const aj = input.airshipJson
    if (typeof aj !== 'object' || aj === null || Array.isArray(aj)) {
      problems.push('airship.json in the app directory must be a JSON object')
    } else {
      const a = aj as Record<string, unknown>
      const extra = Object.keys(a).filter((k) => k !== 'platforms')
      if (extra.length > 0) {
        problems.push(`airship.json has unknown field(s): ${extra.join(', ')} (only platforms is read from the app directory)`)
      }
      if (a.platforms !== undefined) {
        if (!Array.isArray(a.platforms)) {
          problems.push(`airship.json platforms must be an array of ${PLATFORM_IDS.join(' / ')}`)
        } else {
          const bad = a.platforms.filter(
            (x) => typeof x !== 'string' || !(PLATFORM_IDS as readonly string[]).includes(x)
          )
          if (bad.length > 0) {
            problems.push(
              `airship.json platforms contains unknown entries: ${bad.map((b) => JSON.stringify(b)).join(', ')} (allowed: ${PLATFORM_IDS.join(', ')})`
            )
          } else {
            platforms = a.platforms as PlatformId[]
          }
        }
      }
    }
  }

  if (problems.length > 0 || id === null || version === null || displayName === null) {
    return { manifest: null, main: null, problems }
  }

  const manifest: PackageManifest = {
    schemaVersion: SCHEMA_VERSION,
    id,
    name: displayName,
    version,
    ...(platforms && platforms.length > 0 ? { platforms } : {})
  }
  return { manifest, main, problems }
}
