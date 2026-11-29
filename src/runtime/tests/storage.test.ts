import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ST-001 ~ ST-007: where settings and data land on disk.
 *
 * Runs the real settings.ts against a temp home that is wiped each pass (airship's
 * home is the .airship under it) — "what happens when a write goes bad" can only be
 * verified against a real filesystem; in a stand-in the disk is always healthy.
 */

const ROOT = join(__dirname, '.tmp', 'settings-home')
/** The home the electron stand-in's getPath('home') returns: the layout derives from here (paths.ts) */
const AIRSHIP = join(ROOT, '.airship')

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  return {
    app: { getPath: () => p(__dirname, '.tmp', 'settings-home'), getVersion: () => '0.0.0-test' }
  }
})

const { settings } = await import('../main/services/settings')
const { appSettingsFile } = await import('../main/services/paths')

function resetDisk(app: string): void {
  // Clear only this app's own file: deleting the whole AIRSHIP tree would also take logs/ away,
  // and the ST-004 case reads the same day's log right now — that is where flaky suite-red comes from.
  // The settings in-memory cache cannot be reset per test case, so each case claims one app and its key names stay independent.
  rmSync(join(AIRSHIP, 'data', app), { recursive: true, force: true })
  mkdirSync(join(AIRSHIP, 'data'), { recursive: true })
}

function fileOf(app: string): string {
  return appSettingsFile(app)
}

describe('One settings file per app; the runtime holds none of its own', () => {
  it('ST-001 apps cannot see each other\'s settings; on disk they are two files', () => {
    // This case asserts "the other app's file does not exist", so wipe both sides first — leave nothing from the previous round
    resetDisk('airship-ffmpeg')
    resetDisk('airship-s3')
    settings.set('airship-ffmpeg', 'prefs', { crf: 20 })
    expect(settings.get('airship-s3', 'prefs', null)).toBeNull()
    expect(settings.get('airship-ffmpeg', 'prefs', null)).toEqual({ crf: 20 })

    expect(existsSync(fileOf('airship-ffmpeg'))).toBe(true)
    expect(existsSync(fileOf('airship-s3'))).toBe(false)
    expect(join(fileOf('airship-ffmpeg')).replace(/\\/g, '/')).toMatch(/\.airship\/data\/airship-ffmpeg\/settings\.json$/)
    // The runtime has no settings file of its own: settings.json must not appear at the root of the home
    expect(existsSync(join(AIRSHIP, 'settings.json'))).toBe(false)
  })

  it('ST-002 writing undefined deletes the key', () => {
    settings.set('airship-ffmpeg', 'temp', '留着')
    settings.set('airship-ffmpeg', 'temp', undefined)
    expect(settings.get('airship-ffmpeg', 'temp', '回落值')).toBe('回落值')
    const stored = JSON.parse(readFileSync(fileOf('airship-ffmpeg'), 'utf8')) as Record<string, unknown>
    expect('temp' in stored).toBe(false)
  })
})

describe('Writes land via "temp file + rename"', () => {
  it('ST-003 after a write only the real file remains, and its content is complete JSON', () => {
    resetDisk('airship-reader')
    settings.set('airship-reader', 'prefs', { fontScale: 1.2 })
    expect(existsSync(`${fileOf('airship-reader')}.tmp`)).toBe(false)
    const text = readFileSync(fileOf('airship-reader'), 'utf8')
    expect(JSON.parse(text)).toEqual({ prefs: { fontScale: 1.2 } })
    expect(text).toContain('\n  "prefs"')
  })
})

describe('A corrupt file is not fatal', () => {
  it('ST-004 on parse failure: rename to keep evidence, log it, start from empty', () => {
    resetDisk('airship-dago')
    mkdirSync(join(AIRSHIP, 'data', 'airship-dago'), { recursive: true })
    writeFileSync(fileOf('airship-dago'), '{ 残缺', 'utf8')

    expect(settings.get('airship-dago', 'anything', '回落')).toBe('回落')
    expect(existsSync(fileOf('airship-dago'))).toBe(false)
    expect(existsSync(`${fileOf('airship-dago')}.bad`)).toBe(true)

    const day = new Date()
    const logFile = join(AIRSHIP, 'logs', `airship-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.log`)
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''
    // Pinned verbatim: storage.md ST-004 quotes this exact sentence, and settings.ts writes it
    expect(log).toContain('settings file failed to parse, reset to empty')
  })

  it('ST-005 a top-level array also starts from empty', () => {
    resetDisk('airship-s3')
    mkdirSync(join(AIRSHIP, 'data', 'airship-s3'), { recursive: true })
    writeFileSync(fileOf('airship-s3'), '[1,2,3]', 'utf8')
    expect(settings.get('airship-s3', 'k', '回落')).toBe('回落')
    expect(settings.dump('airship-s3')).toEqual({})
  })
})

describe('Consecutive writes and copies', () => {
  it('ST-006 write twice in a row, and the final file contains both', () => {
    resetDisk('airship-ffmpeg')
    settings.set('airship-ffmpeg', 'a', 1)
    settings.set('airship-ffmpeg', 'b', 2)
    const stored = JSON.parse(readFileSync(fileOf('airship-ffmpeg'), 'utf8')) as Record<string, unknown>
    expect({ a: stored['a'], b: stored['b'] }).toEqual({ a: 1, b: 2 })
  })

  it('ST-007 getting everything at once returns a copy; mutating it leaves the main-process copy untouched', () => {
    resetDisk('airship-ffmpeg')
    settings.set('airship-ffmpeg', 'keep', '原值')
    const dump = settings.dump('airship-ffmpeg')
    dump['keep'] = '被外面改了'
    expect(settings.get('airship-ffmpeg', 'keep', '?')).toBe('原值')
  })

  /**
   * ST-008: once registered, the first read/write already lands in the app's own directory.
   *
   * This pins that paths.ts must not cache "which apps exist" as a startup snapshot —
   * when a second instance forwards a package the registry changes but that cache does
   * not, so a newly registered app hits undefined (reading 'data') on its first
   * read/write (hit on a real machine on 2026-11-07; every app took the hit).
   * An id the registry has never seen is used on purpose: the old implementation
   * cannot get a directory for it, the new one creates it on the spot.
   */
  it('ST-008 a package registered after the runtime is up gets its own directory on the very first read/write', async () => {
    const late = 'late-installed'
    resetDisk(late)
    const { paths, appDataDir, appCacheDir, appSettingsFile } = await import('../main/services/paths')
    // Warm the cache first: this step simulates the moment "the runtime just started and does not know this app exists"
    const before = paths()

    const data = appDataDir(late)
    expect(data).toBe(join(before.root, 'data', late))
    expect(existsSync(data), 'the directory must be created on the spot').toBe(true)
    expect(existsSync(appCacheDir(late)), 'same for cache').toBe(true)

    settings.set(late, 'first', '装好之后写的第一笔')
    expect(settings.get(late, 'first', '?')).toBe('装好之后写的第一笔')
    expect(existsSync(appSettingsFile(late)), 'the settings file lands on the app\'s own copy').toBe(true)
    // Asking for the same id twice gives the same path: computing on demand does not mean moving every time
    expect(appDataDir(late)).toBe(data)
  })
})
