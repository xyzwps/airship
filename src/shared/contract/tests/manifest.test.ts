import { describe, expect, it } from 'vitest'
import {
  SCHEMA_VERSION,
  manifestProblems,
  platformIdOf,
  platformIssue,
  sourceAppProblems
} from '@airship/contract'

describe('manifestProblems', () => {
  it('accepts a minimal manifest', () => {
    expect(manifestProblems({ schemaVersion: SCHEMA_VERSION, id: 'my-app', name: 'My App', version: '1.0.0' })).toEqual([])
  })

  it('accepts optional platforms', () => {
    expect(
      manifestProblems({
        schemaVersion: SCHEMA_VERSION,
        id: 'my-app',
        name: 'My App',
        version: '1.0.0',
        platforms: ['windows']
      })
    ).toEqual([])
  })

  it('reports every problem at once', () => {
    const problems = manifestProblems({
      schemaVersion: 2,
      id: 'Bad_ID',
      name: '',
      version: '',
      platforms: ['android'],
      extra: true
    })
    expect(problems.length).toBeGreaterThanOrEqual(5)
    expect(problems.join('\n')).toContain('unknown manifest field')
    expect(problems.join('\n')).toContain('schemaVersion')
    expect(problems.join('\n')).toContain('cannot be the app id')
    expect(problems.join('\n')).toContain('unknown entries')
  })
})

describe('sourceAppProblems', () => {
  const pkg = { name: 'my-app', productName: 'My App', version: '1.2.3', main: 'out/main.js' }

  it('projects the manifest from the app package.json', () => {
    const r = sourceAppProblems({ packageJson: pkg, entries: ['out/main.js', 'package.json'] })
    expect(r.problems).toEqual([])
    expect(r.manifest).toEqual({ schemaVersion: SCHEMA_VERSION, id: 'my-app', name: 'My App', version: '1.2.3' })
    expect(r.main).toBe('out/main.js')
  })

  it('reads platforms from optional airship.json and rejects other keys', () => {
    const ok = sourceAppProblems({
      packageJson: pkg,
      airshipJson: { platforms: ['windows'] },
      entries: ['out/main.js']
    })
    expect(ok.problems).toEqual([])
    expect(ok.manifest?.platforms).toEqual(['windows'])

    const bad = sourceAppProblems({
      packageJson: pkg,
      airshipJson: { platform: ['windows'] },
      entries: ['out/main.js']
    })
    expect(bad.manifest).toBeNull()
    expect(bad.problems.join('\n')).toContain('unknown field')
  })

  it('rejects a main entry missing from the app directory', () => {
    const r = sourceAppProblems({ packageJson: pkg, entries: ['package.json'] })
    expect(r.manifest).toBeNull()
    expect(r.problems.join('\n')).toContain('not in the app directory')
  })

  it('maps node platforms and checks the platform gate', () => {
    expect(platformIdOf('win32')).toBe('windows')
    expect(platformIdOf('freebsd')).toBe('unknown')
    expect(platformIssue({ name: 'My App', platforms: ['windows'] }, 'linux')).toContain('only available on windows')
    expect(platformIssue({ name: 'My App' }, 'linux')).toBeNull()
  })
})
