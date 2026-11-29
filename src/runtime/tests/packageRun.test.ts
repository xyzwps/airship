import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ENTRY,
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  notRegistered,
  packageRejected
} from '@airship/contract'
import type { AppMeta } from '@airship/contract'
import { installPackageAt, packageFixtureRoot, writeArchive } from './helpers/packages'
import { REAL_APPS, manifestOf } from './helpers/realApps'

/**
 * Running a package directly: SH-030~033 (runtime.md) and PK-014 (package.md).
 *
 * All three segments — argv parsing, registration judgement, protocol resolution —
 * are real product code; only Electron is replaced by a bookkeeping stand-in (userData
 * pointed at a temp directory). setup.ts has already registered the repo's real
 * manifests into the active package table, so the genuine life archive serves as evidence here.
 * Authorization happens once at install time (the app installer's welcome page reads
 * only the destination and the backend sentence, PK-033); direct run no longer shows a
 * confirmation card, so there is no dialog-card judgement here — that family
 * (PK-027~030) retired along with runConfirm.
 */

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  const { rmSync: rm, mkdirSync: mk } = await import('node:fs')
  const root = p(__dirname, '.tmp', 'packageRun-userData')
  rm(root, { recursive: true, force: true })
  mk(root, { recursive: true })
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    dialog: { showMessageBoxSync: () => 0 },
    protocol: { handle: () => undefined, registerSchemesAsPrivileged: () => undefined },
    ipcMain: { handle: () => undefined, on: () => undefined }
  }
})

const { archivesFromArgv } = await import('../main/services/runArgs')
const { registerPackage } = await import('../main/services/appRegistry')
const { packageFor, registerPackageAt, validateArchive } = await import('../main/services/packageRegistry')
const { resolvePackageEntry } = await import('../main/services/packageProtocol')
const { sameIdDifferentArchive, usageLine } = await import('../main/messages')

const life = REAL_APPS.find((m) => m.id === 'airship-life-game')!

/** Build a minimal package manifest (for the direct-run judgements; borrows no real app's name; id is the projection of the pack-time injection step) */
function minimalMeta(id: string): AppMeta & { id: string } {
  const meta: AppMeta = { name: `样件 ${id}`, description: '直跑判据用的最小清单' }
  return { ...meta, id }
}

describe('Picking packages from the command line', () => {
  it('SH-030 started without a package path: reads usage, opens no window', () => {
    // Flags and other extensions never count as packages: the parsed list is empty, so no open-window request is ever sent
    expect(archivesFromArgv(['airship.exe', '--no-sandbox', 'notes.txt', '--shot'], 'C:/anywhere')).toEqual([])
    expect(archivesFromArgv(['airship.exe'], 'C:/anywhere')).toEqual([])
    expect(usageLine()).toBe(
      'airship runtime opens no window of its own: hand it a package path (airship.exe <id>.airship), or install an app and use its shortcut.'
    )
  })

  it('SH-031 a relative package path resolves against the handing-over side\'s cwd', () => {
    // Second-instance forwarding: joined against the forwarder's cwd, not the first instance's own
    const forwarderCwd = join(tmpdir(), 'airship-forwarder-cwd')
    expect(archivesFromArgv(['airship.exe', `airship-life-game${PACKAGE_SUFFIX}`], forwarderCwd)).toEqual([
      resolve(forwarderCwd, `airship-life-game${PACKAGE_SUFFIX}`)
    ])
    // An absolute path from a shortcut is kept verbatim, unaffected by cwd
    const absolute = join(packageFixtureRoot(), `airship-life-game${PACKAGE_SUFFIX}`)
    expect(archivesFromArgv(['airship.exe', absolute], 'C:/somewhere/else')).toEqual([absolute])
  })
})

describe('Rejecting failed registrations, item by item', () => {
  it('SH-032 an unqualified package is rejected item by item, never silently one window short', () => {
    const dir = mkdtempSync(join(tmpdir(), 'airship-badpkg-'))
    const broken = writeArchive(join(dir, `broken${PACKAGE_SUFFIX}`), {
      [MANIFEST_NAME]: '{ 残缺',
      'icon.png': '\u0089PNG\r\n\u001a\n'
    })
    const noentry = writeArchive(join(dir, `noentry${PACKAGE_SUFFIX}`), {
      [MANIFEST_NAME]: JSON.stringify({ ...manifestOf(minimalMeta('noentry')), entry: 'page.html' }),
      'icon.png': '\u0089PNG\r\n\u001a\n'
    })

    for (const archive of [broken, noentry]) {
      // The same judge as pack time: the itemized reasons thrown are exactly the ones validateArchive reads out
      const problems = validateArchive(archive).problems
      expect(problems.length, `${basename(archive)} should have problems`).toBeGreaterThan(0)
      let message = ''
      try {
        registerPackage(archive)
      } catch (err) {
        message = err instanceof Error ? err.message : String(err)
      }
      expect(message).toBe(packageRejected(basename(archive), problems))
      expect(message).toContain(`This package cannot run: ${basename(archive)}`)
      for (const problem of problems) expect(message).toContain(`  · ${problem}`)
    }
  })

  it('SH-033 same id + same archive returns the table\'s copy; a different archive is refused, naming where each one lives', () => {
    const active = join(packageFixtureRoot(), `airship-life-game${PACKAGE_SUFFIX}`)
    expect(packageFor('airship-life-game')?.archive).toBe(active)

    // Pointing the same archive again: still the table's copy (the window side focuses on this; see windows.test.ts)
    const again = registerPackageAt(active)
    expect(again.problems).toEqual([])
    expect(again.pkg).toBe(packageFor('airship-life-game'))

    // Same id, another archive: refused, no replacement
    const elsewhere = mkdtempSync(join(tmpdir(), 'airship-other-'))
    const other = installPackageAt(elsewhere, life)
    const res = registerPackageAt(other)
    expect(res.pkg).toBeUndefined()
    expect(res.problems).toEqual([sameIdDifferentArchive('airship-life-game', active, other)])
    expect(res.problems[0]).toContain('Close its window first, then run this one.')
    expect(packageFor('airship-life-game')?.archive, 'the old archive must not be replaced').toBe(active)
  })
})

describe('The reachable scope of airship:// is pinned inside this one package', () => {
  it('PK-014 out-of-bounds and unregistered reads each have their own sentence', () => {
    const lifeArchive = join(packageFixtureRoot(), `airship-life-game${PACKAGE_SUFFIX}`)
    const lookup = (id: string): { archive: string; entry: string } | null =>
      id === 'airship-life-game' ? { archive: lifeArchive, entry: DEFAULT_ENTRY } : null

    // An unregistered id: the main process utters its verbatim sentence; no fallback to the entry document
    expect(resolvePackageEntry('airship://ghost/index.html', lookup)).toEqual({ reason: notRegistered('ghost') })

    // Three out-of-bounds spellings: none resolves to any entry outside the package
    for (const url of [
      'airship://airship-life-game/../../windows/win.ini',
      'airship://airship-life-game/%2e%2e/%2e%2e/windows/win.ini',
      'airship://airship-life-game/..\\..\\windows\\win.ini'
    ]) {
      const res = resolvePackageEntry(url, lookup)
      if ('reason' in res) {
        expect(res.reason).toContain('accepts package-relative paths only')
      } else {
        // After the URL collapses the .. segments what remains is still a package-relative name:
        // no .., no backslashes, not absolute, and not the entry document — the archive has no such
        // entry, so the serving step can only answer 404
        expect(res.archive).toBe(lifeArchive)
        expect(res.name.split('/')).not.toContain('..')
        expect(res.name).not.toContain('\\')
        expect(res.name.startsWith('/')).toBe(false)
        expect(res.name).not.toBe(DEFAULT_ENTRY)
      }
    }
  })
})