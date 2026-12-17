import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installerScript, readAppManifest, readWindowsIcon } from '../lib/installer.mjs'

const base = { id: 'demo-app', name: 'Demo', version: '1.0.0', publisher: 'airship' }

describe('installerScript', () => {
  it('omits every icon line when the app carries no icon.ico', () => {
    const script = installerScript(base)
    expect(script).not.toMatch(/MUI_(UN)?ICON/)
    expect(script).not.toContain('$INSTDIR\\icon.ico')
    expect(script).toContain('File /r "app\\*.*"')
    expect(script).toContain('CreateShortcut "$DESKTOP\\Demo.lnk" "$RuntimeDir\\Airship Runtime.exe" \'"$INSTDIR"\'')
  })

  it('wires icon.ico into the wizard, the shortcuts and the uninstall entry when present', () => {
    const script = installerScript({ ...base, hasIcon: true })
    expect(script).toContain('!define MUI_ICON "icon.ico"')
    expect(script).toContain('!define MUI_UNICON "icon.ico"')
    expect(script).toContain('"$INSTDIR\\icon.ico"')
    expect(script).toContain('"DisplayIcon" "$INSTDIR\\icon.ico"')
  })
})

describe('readWindowsIcon', () => {
  it('returns null when the app directory has no icon.ico and the path when present', () => {
    const dir = mkdtempSync(join(tmpdir(), 'airship-icon-'))
    expect(readWindowsIcon(dir)).toBeNull()

    const icon = join(dir, 'icon.ico')
    writeFileSync(icon, Buffer.from([0, 0, 1, 0]))
    expect(readWindowsIcon(dir)).toBe(icon)
  })
})

describe('readAppManifest', () => {
  it('reads the projected manifest and rejects a directory without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'airship-manifest-'))
    expect(() => readAppManifest(dir)).toThrow(/no airship\.json/)
    writeFileSync(
      join(dir, 'airship.json'),
      JSON.stringify({ schemaVersion: 1, id: 'demo-app', name: 'Demo', version: '1.0.0' })
    )
    expect(readAppManifest(dir)).toEqual({ schemaVersion: 1, id: 'demo-app', name: 'Demo', version: '1.0.0' })
  })
})
