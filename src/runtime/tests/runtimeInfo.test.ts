import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordRuntimeVersion } from '../main/runtimeInfo'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'airship-home-'))
  process.env.AIRSHIP_HOME = home
})
afterEach(() => {
  delete process.env.AIRSHIP_HOME
  rmSync(home, { recursive: true, force: true })
})

describe('recordRuntimeVersion', () => {
  it('writes the version marker at the airship home root', () => {
    const file = recordRuntimeVersion('0.5.0')
    expect(file).toBe(join(home, 'runtime.json'))
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: '0.5.0' })
  })

  it('overwrites a stale marker', () => {
    recordRuntimeVersion('0.4.0')
    recordRuntimeVersion('0.5.0')
    expect(JSON.parse(readFileSync(join(home, 'runtime.json'), 'utf8'))).toEqual({ version: '0.5.0' })
  })
})
