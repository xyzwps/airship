import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stageApp } from '../lib/stage.mjs'

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'airship-stage-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-app', version: '1.0.0', main: 'main.js' }))
  writeFileSync(join(dir, 'main.js'), 'console.log("hi")\n')
  writeFileSync(join(dir, 'icon.ico'), Buffer.from([0, 0, 1, 0]))
  return dir
}

describe('stageApp', () => {
  it('copies the app directory and writes the projected manifest', () => {
    const appDir = fixture()
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { dir, manifest } = stageApp({ builtDir: appDir, outRoot: out })
    expect(dir).toBe(join(out, 'fixture-app'))
    expect(manifest).toEqual({ schemaVersion: 1, id: 'fixture-app', name: 'fixture-app', version: '1.0.0' })
    expect(JSON.parse(readFileSync(join(dir, 'airship.json'), 'utf8'))).toEqual(manifest)
    expect(readFileSync(join(dir, 'main.js'), 'utf8')).toBe('console.log("hi")\n')
    expect(existsSync(join(dir, 'icon.ico'))).toBe(true)
  })

  it('stages without icon.ico (the icon is optional)', () => {
    const appDir = fixture()
    rmSync(join(appDir, 'icon.ico'))
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { dir } = stageApp({ builtDir: appDir, outRoot: out })
    expect(existsSync(join(dir, 'icon.ico'))).toBe(false)
    expect(existsSync(join(dir, 'airship.json'))).toBe(true)
  })

  it('projects platforms from an optional source airship.json', () => {
    const appDir = fixture()
    writeFileSync(join(appDir, 'airship.json'), JSON.stringify({ platforms: ['windows'] }))
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { dir, manifest } = stageApp({ builtDir: appDir, outRoot: out })
    expect(manifest.platforms).toEqual(['windows'])
    expect(JSON.parse(readFileSync(join(dir, 'airship.json'), 'utf8'))).toEqual(manifest)
  })

  it('skips named top-level entries such as node_modules', () => {
    const appDir = fixture()
    writeFileSync(join(appDir, 'node_modules-link.txt'), 'x')
    const out = join(mkdtempSync(join(tmpdir(), 'airship-out-')), 'out')
    const { dir } = stageApp({ builtDir: appDir, outRoot: out, skipNames: ['node_modules-link.txt'] })
    expect(existsSync(join(dir, 'node_modules-link.txt'))).toBe(false)
  })

  it('refuses an invalid id from package.json name', () => {
    const appDir = fixture()
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'Bad Name', version: '1.0.0', main: 'main.js' }))
    expect(() => stageApp({ builtDir: appDir, outRoot: join(appDir, 'out') })).toThrow(/cannot be the app id/)
  })
})
