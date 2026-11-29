import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAppManifest } from '@airship/cli'
import { iconProblems, manifestProblems } from '@airship/contract'
import { platformIssue } from '@airship/contract'
import { PLATFORM_IDS } from '@airship/contract'
import { APP_ID_PATTERN } from '@airship/contract'
import { DEFAULT_ENTRY, MANIFEST_NAME, PACKAGE_SUFFIX } from '@airship/contract'
import {
  APPS_DIR,
  REAL_APP_IDS,
  REAL_APPS,
  appSourceProblems,
  manifestProblemsOf
} from './helpers/realApps'
import { packageArchivesIn, packageFixtureRoot, readArchiveEntryText } from './helpers/packages'
import { archiveEntryNames } from '../main/services/packageArchive'
import { appsAvailableOn, registeredPackages, validateArchive } from '../main/services/packageRegistry'
import type { AppMeta } from '@airship/contract'

/**
 * AP-001 ~ AP-012: an app's outward shape and registration rules.
 *
 * The validation rules live in `shared/contract/registryRules.ts` (called by
 * both the packaging step and registration), so "missing one piece blows up"
 * can be verified with synthetic input; and "the harness packages ARE the
 * repo's real manifests" is verified against **real archives**: setup.ts has
 * already laid the real manifests into `<id>.airship` and registered each into
 * the active package table, and here the same judgment (validateArchive) reads
 * them back and compares.
 *
 * Product code no longer holds an app roster (the table only carries packages
 * handed in by argv), so this suite ships its own glob over the real
 * manifests — the harness is in `helpers/realApps.ts`, which states plainly
 * that it may only live there.
 */

/** Synthetic manifest projection: app.ts writes no id; this simulates the shape after the packaging step injects it */
function meta(over: Partial<AppMeta> & { id: string; name: string }): AppMeta & { id: string } {
  return { description: '测试', ...over } as AppMeta & { id: string }
}

const root = packageFixtureRoot()

describe('a missing piece is spelled out at registration time', () => {
  it('AP-001 one of the four files missing, and the packaging step says which', () => {
    // The four source-side files: manifest, entry document, entry script, icon (an app.ts not exporting app is thrown by the packaging pipeline itself)
    for (const id of REAL_APP_IDS) {
      expect(appSourceProblems(id), `${id} should have all four files`).toEqual([])
    }
  })

  it('AP-002 the source image is only icon.png; retired formats are refused by name', () => {
    expect(iconProblems('foo', [])[0]).toContain('missing icon apps/foo/icon.png')

    // svg / jpg / jpeg / webp retired on 2026-11-26: not "missing" — refused by name
    const stale = iconProblems('foo', ['./foo/icon.svg'])
    expect(stale[0]).toContain('unrecognized source-image format: ./foo/icon.svg')
    expect(stale[0]).toContain('keep exactly one apps/foo/icon.png')
    // With the name pinned to icon.png, a second file on the same level is impossible — the "several images" criterion retired together with the format narrowing
    expect(iconProblems('foo', ['./foo/icon.png'])).toEqual([])
    // The real package root holds only the source icon.png and the shell's icon.ico (assets/ does not count)
    for (const name of packageArchivesIn(root)) {
      const icons = archiveEntryNames(join(root, name))
        .filter((n) => !n.includes('/') && n.startsWith('icon.'))
        .sort()
      expect(icons, `icons at the package root of ${name}`).toEqual(['icon.ico', 'icon.png'])
    }
  })

  it('AP-003 manifest id equals the archive name: app.ts writes no id, the packaging step injects it from the project name', async () => {
    // No id field in app.ts source — the single source of truth is the directory name / package.json name, injected into manifest.json at packaging
    for (const id of REAL_APP_IDS) {
      const appTs = readFileSync(join(APPS_DIR, id, 'app.ts'), 'utf8')
      expect(appTs, `${id}'s app.ts must not write id again`).not.toMatch(/^\s*id:/m)
    }

    // The "written once" half: the packaging pipeline reads an id left in app.ts and throws naming it on the spot
    const work = mkdtempSync(join(tmpdir(), 'airship-ap003-'))
    const staleManifest = join(work, 'app.ts')
    writeFileSync(staleManifest, "export const app = { id: 'dup', name: 'x', description: '' }\n", 'utf8')
    // 'should not declare id' is the literal thrown by src/cli/lib/manifest.mjs — the assertion must match that wording
    await expect(readAppManifest({ appTs: staleManifest, workDir: work, id: 'dup', sdkVersion: '0.0.0-test' })).rejects.toThrow(
      'should not declare id'
    )

    // Every real archive passes the same judgment; manifest id matches the archive name
    const names = packageArchivesIn(root)
    expect(names.map((n) => n.slice(0, -PACKAGE_SUFFIX.length)).sort()).toEqual(REAL_APP_IDS)
    for (const name of names) {
      const checked = validateArchive(join(root, name))
      expect(checked.problems, checked.problems.join('\n')).toEqual([])
      expect(checked.manifest!.id).toBe(name.slice(0, -PACKAGE_SUFFIX.length))
    }
    for (const pkg of registeredPackages()) {
      expect(
        pkg.archive.endsWith(`${pkg.meta.id}${PACKAGE_SUFFIX}`),
        `the archive name of ${pkg.meta.id} must end with <id>${PACKAGE_SUFFIX}`
      ).toBe(true)
    }
  })

  it('AP-004 a duplicate id is refused', () => {
    const dup = manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A' }), ['a'])
    expect(dup).toEqual(['apps/a/app.ts: duplicate id "a"'])
    expect(manifestProblems('apps/b/app.ts', meta({ id: 'a', name: 'B' }), ['a'])).toEqual([
      'apps/b/app.ts: duplicate id "a"'
    ])

    // And the repo really has no two manifests colliding on one id
    const ids = REAL_APPS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('the manifest only states facts about the app itself', () => {
  it('AP-006 the platforms field only uses recognized names; absent means all platforms', () => {
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', platforms: ['win'] as never }), [])).toEqual(
      ['apps/a/app.ts: unrecognized platform "win" (manifest platforms only accepts windows / macos / linux)']
    )

    expect(platformIssue(meta({ id: 'a', name: 'A' }), 'linux')).toBeNull()
    expect(platformIssue(meta({ id: 'a', name: 'A', platforms: [] }), 'macos')).toBeNull()

    const only = meta({ id: 'airship-wsld', name: 'WSLD', platforms: ['windows'] })
    expect(platformIssue(only, 'windows')).toBeNull()
    expect(platformIssue(only, 'macos')).toBe('It is only available on windows; this machine is macos')
    expect(platformIssue(only, 'unknown')).toContain('this machine is unknown')

    for (const m of REAL_APPS) {
      for (const p of m.platforms ?? []) expect(PLATFORM_IDS).toContain(p)
    }
  })

  it('AP-007 the manifest has no icon field and no order field', () => {
    const fields = Object.keys(meta({ id: 'a', name: 'A' }))
    expect(fields).not.toContain('iconPath')
    expect(fields).not.toContain('icon')
    expect(fields).not.toContain('order')

    // And the type source gives neither field a back door
    const type = readFileSync(join(__dirname, '..', '..', 'shared', 'contract', 'app.ts'), 'utf8')
    expect(type).not.toMatch(/^\s*icon\??:/m)
    expect(type).not.toMatch(/^\s*order\??:/m)

    // Nor do the manifests landed in real packages: no archive's manifest.json carries these three keys
    for (const name of packageArchivesIn(root)) {
      const text = readArchiveEntryText(join(root, name), MANIFEST_NAME)
      const manifest = JSON.parse(text ?? '{}') as Record<string, unknown>
      expect(Object.keys(manifest).length, `${name} should carry a readable manifest`).toBeGreaterThan(0)
      for (const key of ['iconPath', 'icon', 'order']) expect(manifest, `${name} must not write ${key}`).not.toHaveProperty(key)
    }
  })

  it('AP-012 default window sizes must be positive integers; absent means all-runtime-default', () => {
    expect(
      manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultWidth: 900, defaultHeight: 620 }), [])
    ).toEqual([])
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultWidth: 1280 }), [])).toEqual([])
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultWidth: 0 }), [])).toEqual([
      'apps/a/app.ts: manifest defaultWidth must be a positive integer of pixels, got 0'
    ])
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultHeight: -1 }), [])).toEqual([
      'apps/a/app.ts: manifest defaultHeight must be a positive integer of pixels, got -1'
    ])
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultWidth: 900.5 }), [])).toEqual([
      'apps/a/app.ts: manifest defaultWidth must be a positive integer of pixels, got 900.5'
    ])
    expect(manifestProblems('apps/a/app.ts', meta({ id: 'a', name: 'A', defaultWidth: 'wide' as never }), [])).toEqual(
      ['apps/a/app.ts: manifest defaultWidth must be a positive integer of pixels, got "wide"']
    )

    for (const m of REAL_APPS) {
      for (const key of ['defaultWidth', 'defaultHeight'] as const) {
        const v = m[key]
        if (v !== undefined) expect(Number.isInteger(v) && v > 0, `${m.id} has ${key}=${String(v)}`).toBe(true)
      }
    }
  })

  it('AP-015 every real manifest passes the same package-shape judgment, and the id passes the shape rule too', () => {
    for (const m of REAL_APPS) {
      expect(APP_ID_PATTERN.test(m.id), `id "${m.id}" should fit the shape`).toBe(true)
      expect(manifestProblemsOf(m), `${m.id}'s manifest projected into a package manifest should have zero problems`).toEqual([])
    }
  })
})

describe('the packages handed in by the command line are the app roster', () => {
  it('AP-009 display order is decided by the runtime lexicographically; apps get no vote', () => {
    const names = appsAvailableOn('windows').map((p) => p.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'zh')))
    // The manifest has no order-type field to write (pinned by AP-007); the order is entirely the runtime's
    for (const m of REAL_APPS) expect(m).not.toHaveProperty('order')
  })

  it('AP-010 adding an app changes no file in the runtime', () => {
    // The literal scan lives in architecture.test.ts (only it has the full picture of the runtime side);
    // what is pinned here is the other half: every app directory has its four files, and the package name comes from the directory name (= id)
    for (const id of REAL_APP_IDS) {
      expect(appSourceProblems(id), `src/apps/${id}`).toEqual([])
    }
    // The entry document references main.tsx by relative path: the package resolves wherever it moves
    for (const id of REAL_APP_IDS) {
      const html = readFileSync(join(APPS_DIR, id, DEFAULT_ENTRY), 'utf8')
      expect(html, `the entry html of ${id} must reference ./main.tsx`).toContain('src="./main.tsx"')
    }
  })

  it('AP-006b platform filtering: unstated means everywhere, stated and mismatched means absent', () => {
    const onWindows = appsAvailableOn('windows').map((p) => p.id)
    const onLinux = appsAvailableOn('linux').map((p) => p.id)

    for (const m of REAL_APPS) {
      const wanted = m.platforms
      if (!wanted || wanted.length === 0) {
        expect(onWindows, `${m.id} states no platforms, so it must be visible on Windows`).toContain(m.id)
        expect(onLinux, `${m.id} states no platforms, so it must be visible on Linux`).toContain(m.id)
        continue
      }
      expect(onWindows.includes(m.id), `${m.id} declares ${wanted.join('/')}`).toBe(wanted.includes('windows'))
      expect(onLinux.includes(m.id), `${m.id} declares ${wanted.join('/')}`).toBe(wanted.includes('linux'))
    }
  })
})
