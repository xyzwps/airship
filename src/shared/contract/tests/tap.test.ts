import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  tapAppsProblems,
  tapEntryMatchProblems,
  tapRuntimeProblems,
  type PackageManifest,
  type TapAppEntry
} from '@fluyt/contract'

const sha = (c: string) => c.repeat(64)

const appEntry = (over: Record<string, unknown> = {}) => ({
  id: 'my-app',
  name: 'My App',
  description: 'does things',
  version: '1.0.0',
  url: 'https://github.com/xyzwps/fluyt/releases/download/app-my-app-v1.0.0/my-app-1.0.0.zip',
  sha256: sha('a'),
  size: 1234,
  ...over
})

describe('tapAppsProblems', () => {
  it('accepts an empty array and a full entry', () => {
    expect(tapAppsProblems([])).toEqual([])
    expect(tapAppsProblems([appEntry(), appEntry({ id: 'other-app', platforms: ['windows'], icon: 'icons/other-app.ico' })])).toEqual([])
  })

  it('rejects a non-array', () => {
    expect(tapAppsProblems({}).join('\n')).toContain('must be a JSON array')
  })

  it('reports every problem at once', () => {
    const problems = tapAppsProblems([
      appEntry({ id: 'Bad_ID', version: '', url: 'ftp://x', sha256: 'abc', size: 0, extra: 1 })
    ]).join('\n')
    expect(problems).toContain('unknown entry field')
    expect(problems).toContain('cannot be the app id')
    expect(problems).toContain('no version')
    expect(problems).toContain('absolute http(s) URL')
    expect(problems).toContain('sha256')
    expect(problems).toContain('size')
  })

  it('rejects duplicate ids and escaping icon paths', () => {
    const problems = tapAppsProblems([appEntry(), appEntry(), appEntry({ id: 'x-app', icon: '../evil.ico' })]).join('\n')
    expect(problems).toContain('duplicate id "my-app"')
    expect(problems).toContain('icon must be a path inside the tap repository')
  })
})

describe('tapRuntimeProblems', () => {
  it('accepts a valid runtime entry with per-platform assets', () => {
    expect(
      tapRuntimeProblems({
        version: '0.5.0',
        assets: {
          windows: {
            url: 'https://github.com/xyzwps/fluyt/releases/download/runtime-v0.5.0/fluyt-runtime-Setup-0.5.0-x64.exe',
            sha256: sha('b'),
            size: 99
          },
          linux: {
            url: 'https://github.com/xyzwps/fluyt/releases/download/runtime-v0.5.0/fluyt-runtime_0.5.0_amd64.deb',
            sha256: sha('c'),
            size: 77
          }
        }
      })
    ).toEqual([])
  })

  it('rejects a non-object and bad fields', () => {
    expect(tapRuntimeProblems([]).join('\n')).toContain('must be a JSON object')
    const problems = tapRuntimeProblems({
      version: '',
      url: 'nope',
      assets: {
        windows: { url: 'nope', sha256: 'A'.repeat(64), size: -1, extra: 1 },
        solaris: { url: 'https://x/y', sha256: sha('d'), size: 1 }
      }
    }).join('\n')
    expect(problems).toContain('unknown entry field')
    expect(problems).toContain('no version')
    expect(problems).toContain('unknown platform')
    expect(problems).toContain('assets.windows: unknown field')
    expect(problems).toContain('assets.windows: url')
    expect(problems).toContain('assets.windows: sha256')
    expect(problems).toContain('assets.windows: size')
  })

  it('rejects entries without any platform asset', () => {
    const problems = tapRuntimeProblems({ version: '0.5.0', assets: {} }).join('\n')
    expect(problems).toContain('at least one platform asset')
  })
})

describe('tapEntryMatchProblems', () => {
  const entry = appEntry({ platforms: ['windows'] }) as unknown as TapAppEntry

  it('passes when id, version and platforms agree', () => {
    const manifest: PackageManifest = { schemaVersion: 1, id: 'my-app', name: 'My App', version: '1.0.0', platforms: ['windows'] }
    expect(tapEntryMatchProblems(manifest, entry)).toEqual([])
  })

  it('reports disagreeing id, version and platforms', () => {
    const manifest: PackageManifest = { schemaVersion: 1, id: 'other', name: 'Other', version: '2.0.0' }
    const problems = tapEntryMatchProblems(manifest, entry).join('\n')
    expect(problems).toContain('id')
    expect(problems).toContain('version')
    expect(problems).toContain('platforms')
  })
})

describe('compareVersions', () => {
  it('orders numeric cores', () => {
    expect(compareVersions('0.3.2', '0.3.10')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1)
  })

  it('puts prereleases before the release', () => {
    expect(compareVersions('0.5.0-snapshot', '0.5.0')).toBe(-1)
    expect(compareVersions('0.5.0-snapshot', '0.5.0-snapshot')).toBe(0)
    expect(compareVersions('0.5.0-alpha.2', '0.5.0-alpha.10')).toBe(-1)
    expect(compareVersions('0.5.0-beta', '0.5.0-alpha')).toBe(1)
    expect(compareVersions('0.5.0-1', '0.5.0-alpha')).toBe(-1)
  })

  it('returns null for unrecognized versions', () => {
    expect(compareVersions('1.0', '1.0.0')).toBeNull()
    expect(compareVersions('1.0.0', 'latest')).toBeNull()
  })
})
