import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readAppManifest, resolveMainEntry, syncLinuxIcon, syncTaskbarIcon } from '../main/app'

const manifest = { schemaVersion: 1, id: 'demo-app', name: 'Demo', version: '1.0.0' }

function makeAppDir(entries: Record<string, string | Uint8Array>): string {
  const dir = mkdtempSync(join(tmpdir(), 'fluyt-app-'))
  for (const [k, v] of Object.entries(entries)) writeFileSync(join(dir, k), v)
  return dir
}

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'fluyt-home-'))
  process.env.FLUYT_HOME = home
})
afterEach(() => {
  delete process.env.FLUYT_HOME
  rmSync(home, { recursive: true, force: true })
})

describe('app', () => {
  it('reads and validates the manifest from the app root', () => {
    const dir = makeAppDir({ 'fluyt.json': JSON.stringify(manifest), 'package.json': '{}' })
    expect(readAppManifest(dir).manifest).toEqual(manifest)
  })

  it('rejects an app directory without a manifest', () => {
    const dir = makeAppDir({ 'package.json': '{}' })
    expect(() => readAppManifest(dir)).toThrow(/no fluyt\.json/)
  })

  it('rejects an invalid manifest', () => {
    const dir = makeAppDir({ 'fluyt.json': JSON.stringify({ ...manifest, id: 'Bad' }) })
    expect(() => readAppManifest(dir)).toThrow(/cannot run/)
  })

  it('rejects a missing app directory', () => {
    expect(() => readAppManifest(join(home, 'nope'))).toThrow(/app directory not found/)
  })

  it('flattens icon.ico when present and clears the flattened copy when absent', () => {
    const withIcon = makeAppDir({
      'fluyt.json': JSON.stringify(manifest),
      'icon.ico': new Uint8Array([0, 0, 1, 0])
    })
    const flattened = join(home, 'icons', 'demo-app.ico')
    expect(syncTaskbarIcon(withIcon, manifest)).toBe(flattened)
    expect(readFileSync(flattened)).toEqual(Buffer.from([0, 0, 1, 0]))

    const withoutIcon = makeAppDir({ 'fluyt.json': JSON.stringify(manifest) })
    expect(syncTaskbarIcon(withoutIcon, manifest)).toBeNull()
    expect(existsSync(flattened)).toBe(false)
  })

  it('flattens icon.png for Linux and clears the flattened copy when absent', () => {
    const withIcon = makeAppDir({
      'fluyt.json': JSON.stringify(manifest),
      'icon.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    })
    const flattened = join(home, 'icons', 'demo-app.png')
    expect(syncLinuxIcon(withIcon, manifest)).toBe(flattened)
    expect(readFileSync(flattened)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const withoutIcon = makeAppDir({ 'fluyt.json': JSON.stringify(manifest) })
    expect(syncLinuxIcon(withoutIcon, manifest)).toBeNull()
    expect(existsSync(flattened)).toBe(false)
  })

  it('resolves the app main entry and refuses escapes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fluyt-app-'))
    writeFileSync(join(dir, 'main.js'), '')
    expect(resolveMainEntry(dir, { main: './main.js' })).toBe(join(dir, 'main.js'))
    expect(() => resolveMainEntry(dir, { main: '../main.js' })).toThrow(/escapes/)
    rmSync(dir, { recursive: true, force: true })
  })
})
