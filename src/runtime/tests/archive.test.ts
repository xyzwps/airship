import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { ensureExtracted, extractTaskbarIcon, readArchiveManifest, resolveMainEntry } from '../main/archive'

function makeArchive(entries: Record<string, string | Uint8Array>): string {
  const dir = mkdtempSync(join(tmpdir(), 'airship-archive-'))
  const file = join(dir, 'demo.airship')
  const table: Record<string, Uint8Array> = {}
  for (const [k, v] of Object.entries(entries)) table[k] = typeof v === 'string' ? strToU8(v) : v
  writeFileSync(file, zipSync(table))
  return file
}

const manifest = { schemaVersion: 1, id: 'demo-app', name: 'Demo', version: '1.0.0' }

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'airship-home-'))
  process.env.AIRSHIP_HOME = home
})
afterEach(() => {
  delete process.env.AIRSHIP_HOME
  rmSync(home, { recursive: true, force: true })
})

describe('archive', () => {
  it('reads and validates the manifest without unpacking the rest', () => {
    const file = makeArchive({ 'airship.json': JSON.stringify(manifest), 'package.json': '{}' })
    expect(readArchiveManifest(file).manifest).toEqual(manifest)
  })

  it('rejects an archive without a manifest', () => {
    const file = makeArchive({ 'package.json': '{}' })
    expect(() => readArchiveManifest(file)).toThrow(/no airship\.json/)
  })

  it('rejects an invalid manifest', () => {
    const file = makeArchive({ 'airship.json': JSON.stringify({ ...manifest, id: 'Bad' }) })
    expect(() => readArchiveManifest(file)).toThrow(/cannot run/)
  })

  it('extracts into apps/<id>/app and reuses the extraction', () => {
    const file = makeArchive({
      'airship.json': JSON.stringify(manifest),
      'package.json': JSON.stringify({ main: 'main.js' }),
      'main.js': 'x'
    })
    const loaded = readArchiveManifest(file)
    const appDir = ensureExtracted(file, loaded)
    expect(appDir).toBe(join(home, 'apps', 'demo-app', 'app'))
    expect(readFileSync(join(appDir, 'main.js'), 'utf8')).toBe('x')
    expect(ensureExtracted(file, loaded)).toBe(appDir)
  })

  it('refuses an entry that escapes the package directory', () => {
    const file = makeArchive({
      'airship.json': JSON.stringify(manifest),
      'package.json': '{}',
      '../evil.txt': 'oops'
    })
    const loaded = readArchiveManifest(file)
    expect(() => ensureExtracted(file, loaded)).toThrow(/unsafe entry path/)
    expect(existsSync(join(home, 'apps', 'demo-app', 'evil.txt'))).toBe(false)
  })

  it('flattens icon.ico when present and clears the flattened copy when absent', () => {
    const withIcon = makeArchive({
      'airship.json': JSON.stringify(manifest),
      'package.json': '{}',
      'icon.ico': new Uint8Array([0, 0, 1, 0])
    })
    const flattened = join(home, 'icons', 'demo-app.ico')
    expect(extractTaskbarIcon(readArchiveManifest(withIcon))).toBe(flattened)
    expect(existsSync(flattened)).toBe(true)

    const withoutIcon = makeArchive({ 'airship.json': JSON.stringify(manifest), 'package.json': '{}' })
    expect(extractTaskbarIcon(readArchiveManifest(withoutIcon))).toBeNull()
    expect(existsSync(flattened)).toBe(false)
  })

  it('resolves the app main entry and refuses escapes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'airship-app-'))
    writeFileSync(join(dir, 'main.js'), '')
    expect(resolveMainEntry(dir, { main: './main.js' })).toBe(join(dir, 'main.js'))
    expect(() => resolveMainEntry(dir, { main: '../main.js' })).toThrow(/escapes/)
    rmSync(dir, { recursive: true, force: true })
  })
})
