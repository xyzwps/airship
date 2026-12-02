import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Executable version of the architecture invariants (docs/architecture.md §2, §4, §8).
 *
 * These rules otherwise rely on discipline, and discipline decays, so they are tests:
 * whoever breaks "changing one app requires touching nothing about the others" sees a red
 * test immediately, instead of discovering at the next refactor that everything pokes everything.
 *
 * Directories are split by role: src/runtime (the runtime) / src/apps (the apps) /
 * src/shared (contract and shared packages). App ids are always discovered by scanning
 * directories — the test itself hardcodes no app, otherwise this test would become yet
 * another "adding an app means editing runtime-side files".
 */

const SRC = join(__dirname, '..', '..')
const APPS_DIR = join(SRC, 'apps')
const RUNTIME_DIR = join(SRC, 'runtime')
const SHARED_DIR = join(SRC, 'shared')

/** Scan out all current app ids (only directories with an app.ts manifest count as registered) */
function discoveredAppIds(): string[] {
  return readdirSync(APPS_DIR)
    .filter((name) => {
      const p = join(APPS_DIR, name)
      return statSync(p).isDirectory() && existsSync(join(p, 'app.ts'))
    })
    .sort()
}

/** Collect the source files under a directory tree */
function sources(dir: string, exts = ['.ts', '.tsx']): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      // Spec books and test cases live next to the code in each area, but they are not scanned product source
      if (name === 'node_modules' || name === 'out' || name === 'tests' || name === 'specs' || name === '__tests__') continue
      out.push(...sources(p, exts))
    } else if (exts.some((e) => name.endsWith(e))) {
      // Test files are allowed to mention app names for the sake of assertions
      if (!name.endsWith('.test.ts') && !name.endsWith('.test.tsx')) out.push(p)
    }
  }
  return out
}

// Repo root (one level above src): package manifests and build tooling are checked at this level
const REPO = join(__dirname, '..', '..', '..')
const ROOT = REPO

/** All source files under a directory tree (including the test tooling itself) */
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'out' || name === '.tmp') continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/.(ts|tsx|mjs|mts)$/.test(name)) out.push(p)
  }
  return out
}

/** Only the files at the top level of a directory */
function topLevelSources(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((n) => /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n))
    .map((n) => join(dir, n))
}

/**
 * Crude comment stripping: enough to stop false positives from "a doc mentioning some app".
 * Protects `file://` and `https://` — the // after a colon is not a comment start.
 */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** Extract all import specifiers in a file */
function importSpecifiers(file: string): string[] {
  const code = stripComments(readFileSync(file, 'utf8'))
  const re = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
  const out: string[] = []
  for (let m = re.exec(code); m !== null; m = re.exec(code)) out.push(m[1]!)
  return out
}

/** Normalize a relative specifier to an absolute posix path; alias specifiers return null (judged separately) */
function resolveSpec(file: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = posix.dirname(file.replace(/\\/g, '/'))
  return posix.normalize(posix.join(base, spec))
}

const srcPosix = (p: string): string => p.replace(/\\/g, '/')
const APPS_P = srcPosix(APPS_DIR)
const SHARED_P = srcPosix(SHARED_DIR)
const RUNTIME_P = srcPosix(RUNTIME_DIR)

/**
 * Package name → directory. After npm workspaces, boundaries are no longer written only in
 * comments: importing `@airship/<pkg>` means importing that package, and touching its
 * internal files is blocked either by exports or by this test.
 */
const APP_NAMES = new Set(discoveredAppIds().map((id) => `@airship/${id}`))
/** Subpaths outsiders are allowed to reach into (the SDK's public sub-entries) */
// The SDK's three public sub-entries: the test double, the baseline styles, the CSP injection plugin for build configs
const ALLOWED_SUBPATHS = ['@airship/sdk/testing', '@airship/sdk/styles.css', '@airship/sdk/vite']

/** Which app package a specifier points at (npm name or relative path both count) */
function appTarget(file: string, spec: string): string | null {
  if (spec.startsWith('@airship/')) {
    const name = spec.slice('@airship/'.length).split('/')[0]!
    return APP_NAMES.has(`@airship/${name}`) ? name : null
  }
  const resolved = resolveSpec(file, spec)
  if (!resolved || !resolved.startsWith(APPS_P + '/')) return null
  return resolved.slice(APPS_P.length + 1).split('/')[0] ?? null
}

/** Which area a specifier points at (runtime / sdk / shared / apps / none) */
function areaTarget(file: string, spec: string): string | null {
  if (spec.startsWith('@airship/runtime')) return 'runtime'
  if (spec.startsWith('@airship/sdk')) return 'sdk'
  if (spec.startsWith('@airship/contract') || spec.startsWith('@airship/textdecode') || spec.startsWith('@airship/components'))
    return 'shared'
  const resolved = resolveSpec(file, spec)
  if (!resolved) return null
  if (resolved.startsWith(RUNTIME_P + '/')) return 'runtime'
  if (resolved.startsWith(srcPosix(join(SRC, 'sdk')) + '/')) return 'sdk'
  if (resolved.startsWith(SHARED_P + '/')) return 'shared'
  return null
}

describe('app registration', () => {
  it('every app directory has app.ts, index.html, main.tsx and an icon, and app.ts does not write id', () => {
    const dirs = readdirSync(APPS_DIR).filter(
      (n) => statSync(join(APPS_DIR, n)).isDirectory() && n !== 'specs' && n !== 'tests'
    )
    for (const dir of dirs) {
      expect(existsSync(join(APPS_DIR, dir, 'app.ts')), `${dir}/app.ts must exist`).toBe(true)
      // The package carries itself: one entry document plus the script that mounts the component — without either the package cannot open a window
      expect(existsSync(join(APPS_DIR, dir, 'index.html')), `${dir}/index.html must exist`).toBe(true)
      expect(existsSync(join(APPS_DIR, dir, 'main.tsx')), `${dir}/main.tsx must exist`).toBe(true)
      // CSP is injected at build time by src/sdk/csp.ts; apps must not copy one themselves
      const html = readFileSync(join(APPS_DIR, dir, 'index.html'), 'utf8')
      expect(html, `${dir}/index.html must not declare its own CSP`).not.toMatch(/Content-Security-Policy/)
      expect(html, `${dir}/index.html entry script must be a relative path (dev and the package resolve different levels)`).toContain(
        'src="./main.tsx"'
      )
      // Icons are file conventions: the source image is the single apps/<id>/icon.png (svg / jpg / webp retired on 2026-11-26)
      // plus the author's own shell icon icon.ico (PK-036), which does not count as a source image
      expect(existsSync(join(APPS_DIR, dir, 'icon.png')), `${dir}/icon.png must be that source image`).toBe(true)
      const stale = readdirSync(join(APPS_DIR, dir)).filter((n) => /^icon\.(svg|jpe?g|jpeg|webp|gif|bmp)$/.test(n))
      expect(stale, `${dir}/ must not keep retired source-image formats at its root: ${stale.join(', ')}`).toEqual([])
      const meta = readFileSync(join(APPS_DIR, dir, 'app.ts'), 'utf8')
      expect(meta, `${dir}/app.ts must not write id (single source of truth is the directory name / package.json name, injected at pack time)`).not.toMatch(/^\s*id:/m)
    }
  })

  it('discovers at least one app (a wrong glob path cannot silently find zero)', () => {
    expect(discoveredAppIds().length).toBeGreaterThan(0)
  })
})

describe('apps import only the SDK and the contract layer (§4 / I-6)', () => {
  /**
   * AP-013: a package must be able to run inside a different runtime, so neither apps nor
   * the SDK may import runtime implementations directly.
   *
   * The SDK and the contract layer are all an app can see: the SDK gives the host and the
   * look, the contract layer gives the contract and shared packages. Once an app imports
   * `src/runtime/**` directly, "the package carries itself" is fake — that package can
   * never leave this repo again.
   */
  it('AP-013 apps do not import runtime implementations; the SDK imports neither runtime nor apps', () => {
    const violations: string[] = []
    const scanned = [
      ...sources(APPS_DIR),
      ...sources(join(SRC, 'sdk')),
      ...topLevelSources(RUNTIME_DIR).filter((f) => !/\.html$/.test(f))
    ]
    for (const file of scanned) {
      const ownArea = srcPosix(file).slice(SRC.length + 1).split('/')[0]
      for (const spec of importSpecifiers(file)) {
        // runtime-side files importing the SDK are allowed; apps and the SDK importing runtime is not
        const hitsRuntime = areaTarget(file, spec) === 'runtime'
        const sdkIntoApps = ownArea === 'sdk' && appTarget(file, spec) !== null
        const fromAppOrSdk = ownArea === 'apps' || ownArea === 'sdk'
        if ((fromAppOrSdk && hitsRuntime) || sdkIntoApps) violations.push(`${srcPosix(file)} → ${spec}`)
      }
    }
    expect(violations, `apps and the SDK must not import runtime directly:\n${violations.join('\n')}`).toEqual([])
  })

  /**
   * AP-016: every package speaks through its own package.json.
   *
   * An external author copying an app directory out of this repo relies on exactly those
   * files — without them the "template" is just a directory inside this repo.
   */
  it('AP-016 every area is a real package: package.json exists and the name carries the @airship scope', () => {
    const expected = [
      join(SRC, 'runtime', 'package.json'),
      join(SRC, 'sdk', 'package.json'),
      join(SRC, 'cli', 'package.json'),
      join(SRC, 'shared', 'contract', 'package.json'),
      join(SRC, 'shared', 'textdecode', 'package.json'),
      join(SRC, 'shared', 'components', 'package.json'),
      ...discoveredAppIds().map((id) => join(APPS_DIR, id, 'package.json'))
    ]
    for (const file of expected) {
      expect(existsSync(file), `${file.replace(ROOT + '\\', '')} must exist`).toBe(true)
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as {
        name?: string
        private?: boolean
        publishConfig?: { access?: string }
      }
      expect(pkg.name, `${file} name must carry the scope prefix`).toMatch(/^@airship\//)
      // The SDK, the contract layer and the CLI are the three that go to npm (what external authors install); the rest stay private and must not be published by accident.
      // Scoped packages default to restricted, so those three must set access: public — this test shouts when one forgets.
      if (/@airship\/(sdk|contract|cli)/.test(pkg.name ?? '')) {
        expect(pkg.private, `${file} is one of the three published packages and must not be marked private`).toBeFalsy()
        expect(pkg.publishConfig?.access, `${file} must set publishConfig.access = "public"`).toBe('public')
      } else {
        expect(pkg.private, `${file} must be private`).toBe(true)
      }
    }
    // The root declares only workspaces, no scripts (the justfile is the single source of truth for commands)
    const root = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
      workspaces?: string[]
      dependencies?: Record<string, string>
    }
    expect(root.scripts, 'root package.json must not have scripts').toBeUndefined()
    expect(root.workspaces, 'the root must declare workspaces').toContain('src/apps/*')
  })

  /**
   * AP-014: there is exactly one CSP, written in `src/sdk/csp.ts`, injected into every
   * package's entry document at build time.
   *
   * If eight apps each copy a permission string, some version silently drops a
   * `worker-src`; the injector also treats "the app wrote its own CSP" as an error, so
   * this cannot rot quietly. The selection logic also lives in csp.ts (`pickCsp`): only
   * one criterion remains — bundled build or dev.
   */
  it('AP-014 the single CSP source lives in the SDK; app entry html contains none', () => {
    const cspSource = readFileSync(join(SRC, 'sdk', 'csp.ts'), 'utf8')
    expect(cspSource, 'the production CSP must exist').toMatch(/export const AIRSHIP_CSP /)
    expect(cspSource, 'dev needs its own copy: react-refresh inline preamble fails a script-src self-check').toMatch(
      /export const AIRSHIP_CSP_DEV/
    )
    expect(cspSource, 'the CSP selection logic lives in csp.ts; the only criterion is bundled build vs dev').toMatch(
      /export function pickCsp\(input: \{ bundle: boolean \}\)/
    )
    expect(cspSource, 'the two outbound-relaxed tiers retired with net and must not remain in this file').not.toMatch(/_NET/)

    const injector = readFileSync(join(SRC, 'sdk', 'vite', 'cspPlugin.ts'), 'utf8')
    expect(injector, 'the injector must import the selection logic from csp.ts, not pick its own').toMatch(
      /import\s*\{\s*pickCsp\s*\}\s*from\s*'\.\.\/csp\.ts'/
    )
    expect(injector, 'the injector passes exactly one input: bundle or dev').toMatch(
      /pickCsp\(\{ bundle: Boolean\(ctx\.bundle\) \}\)/
    )
    expect(injector, 'no CSP string may appear in the injector — the single source is csp.ts').not.toMatch(/AIRSHIP_CSP/)

    for (const dir of discoveredAppIds()) {
      const html = readFileSync(join(APPS_DIR, dir, 'index.html'), 'utf8')
      expect(html, `src/apps/${dir}/index.html must not declare its own CSP`).not.toMatch(/Content-Security-Policy/)
    }
  })
})

describe('dependency direction (§4 / I-1)', () => {
  it('apps do not import other apps', () => {
    const violations: string[] = []
    for (const file of sources(APPS_DIR)) {
      // The name of the directory the file lives in — pointing at itself is not cross-app
      const own = srcPosix(file).slice(APPS_P.length + 1).split('/')[0]
      for (const spec of importSpecifiers(file)) {
        const target = appTarget(file, spec)
        if (target && target !== own) violations.push(`${file} → ${spec}`)
      }
    }
    expect(violations, `apps must not import each other:\n${violations.join('\n')}`).toEqual([])
  })

  it('shared packages import neither apps nor runtime (shared sits at the bottom of the dependency graph)', () => {
    const violations: string[] = []
    for (const file of sources(SHARED_DIR)) {
      const ownPkg = srcPosix(file).slice(SHARED_P.length + 1).split('/')[0]
      for (const spec of importSpecifiers(file)) {
        const intoApp = appTarget(file, spec) !== null
        const intoRuntime = areaTarget(file, spec) === 'runtime'
        // A relative path escaping your own package directory counts as a bypass ('../contract' is also another package — import it by name)
        const resolved = resolveSpec(file, spec)
        const ownPkgDir = `${SHARED_P}/${ownPkg}`
        const relativeEscape = resolved !== null && !resolved.startsWith(ownPkgDir + '/') && !resolved.startsWith(SHARED_P + '/contract')
        const namedIntoSharedDeep = /^@airship\/(contract|textdecode|components)\//.test(spec)
        if (intoApp || intoRuntime || relativeEscape || namedIntoSharedDeep) violations.push(`${srcPosix(file)} → ${spec}`)
      }
    }
    expect(violations, `shared packages may only depend on the contract layer, and by package name:\n${violations.join('\n')}`).toEqual([])
  })

  it('runtime imports no app — the roster comes from packages passed on the command line', () => {
    const violations: string[] = []
    const scanned = [
      ...topLevelSources(RUNTIME_DIR),
      ...sources(join(RUNTIME_DIR, 'main')),
      ...sources(join(RUNTIME_DIR, 'preload'))
    ]
    for (const file of scanned) {
      for (const spec of importSpecifiers(file)) {
        // It does not even import manifests: packages are pointed at on the command line, and the manifest inside the archive is read at registration time
        if (appTarget(file, spec) !== null) violations.push(`${srcPosix(file)} → ${spec}`)
      }
    }
    expect(violations, `runtime must not import any app (the roster comes from packages passed on the command line):\n${violations.join('\n')}`).toEqual([])
  })
})

describe('package entry points (§8.1 rule 1)', () => {
  it('outsiders import only package entries, never package internals', () => {
    const violations: string[] = []
    const scanned = [...sources(APPS_DIR), ...topLevelSources(RUNTIME_DIR), ...sources(join(SRC, 'sdk')), ...sources(SHARED_DIR)]
    for (const file of scanned) {
      for (const spec of importSpecifiers(file)) {
        if (ALLOWED_SUBPATHS.includes(spec)) continue
        // '@airship/contract/x' — one level deeper is bypassing the entry
        if (/^@airship\/[a-z-]+\//.test(spec)) violations.push(`${srcPosix(file)} → ${spec}`)
      }
    }
    expect(violations, `bypassing a package entry breaks contract visibility:\n${violations.join('\n')}`).toEqual([])
  })
})

describe('old aliases must not come back', () => {
  it('no @shared / @sdk / @apps / @shell / @tests specifiers remain in the repo', () => {
    const stale = /['"]@(shared|sdk|apps|shell|tests)[\\/]/
    const hits: string[] = []
    for (const file of [...sources(APPS_DIR), ...sources(RUNTIME_DIR), ...sources(SHARED_DIR), ...sources(join(SRC, 'sdk')), ...files(join(REPO, 'code'))]) {
      if (stale.test(readFileSync(file, 'utf8'))) hits.push(srcPosix(file))
    }
    expect(hits, `these files still use aliases; specifiers should be @airship/*:\n${hits.join('\n')}`).toEqual([])
  })
})

describe('zero app literals on the runtime side (direct proof of I-5)', () => {
  const appIds = discoveredAppIds()

  // Only scan src/runtime: the runtime must know no specific app.
  // src/shared is not scanned — 'airship-s3' appearing there is a book format name, not an
  // app name, and scanning it would false-positive.
  it('AP-010 adding an app changes no runtime file: no specific app id appears on the runtime side', () => {
    const violations: string[] = []
    const scanned = [
      ...topLevelSources(RUNTIME_DIR),
      ...sources(join(RUNTIME_DIR, 'main')),
      ...sources(join(RUNTIME_DIR, 'preload'))
    ]
    for (const file of scanned) {
      const code = stripComments(readFileSync(file, 'utf8'))
      for (const id of appIds) {
        const quoted = new RegExp(`['"\`]${id}['"\`]`)
        const asPath = new RegExp(`apps/${id}/`)
        if (quoted.test(code) || asPath.test(code)) violations.push(`${srcPosix(file)} mentions "${id}"`)
      }
    }
    expect(
      violations,
      `adding an app must not send anyone back to runtime-side files; yet app names are hardcoded here:\n${violations.join('\n')}`
    ).toEqual([])
  })
})
