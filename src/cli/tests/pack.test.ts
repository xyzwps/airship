import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { packApp } from '../lib/pack.mjs'

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'airship-pack-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-app', version: '1.0.0', main: 'main.js' }))
  writeFileSync(join(dir, 'main.js'), 'console.log("hi")\n')
  writeFileSync(join(dir, 'icon.ico'), Buffer.from([0, 0, 1, 0]))
  return dir
}

describe('packApp', () => {
  it('zips the app directory and writes the projected manifest', () => {
    const appDir = fixture()
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { file, manifest } = packApp({ appDir, outRoot: out })
    expect(file.endsWith('fixture-app.airship')).toBe(true)
    expect(manifest).toEqual({ schemaVersion: 1, id: 'fixture-app', name: 'fixture-app', version: '1.0.0' })

    const entries = unzipSync(new Uint8Array(readFileSync(file)))
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['package.json', 'main.js', 'icon.ico', 'airship.json']))
    expect(JSON.parse(strFromU8(entries['airship.json']!))).toEqual(manifest)
  })

  it('packs without icon.ico (the icon is optional)', () => {
    const appDir = fixture()
    rmSync(join(appDir, 'icon.ico'))
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { file } = packApp({ appDir, outRoot: out })
    const entries = unzipSync(new Uint8Array(readFileSync(file)))
    expect(entries['icon.ico']).toBeUndefined()
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['package.json', 'main.js', 'airship.json']))
  })

  it('refuses an invalid id from package.json name', () => {
    const appDir = fixture()
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'Bad Name', version: '1.0.0', main: 'main.js' }))
    expect(() => packApp({ appDir, outRoot: join(appDir, 'out') })).toThrow(/cannot be the app id/)
  })
})
