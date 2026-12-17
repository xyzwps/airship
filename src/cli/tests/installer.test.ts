import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { extractWindowsIcon, installerScript } from '../lib/installer.mjs'

const base = { id: 'demo-app', name: 'Demo', version: '1.0.0', publisher: 'airship' }

describe('installerScript', () => {
  it('omits every icon line when the package carries no icon.ico', () => {
    const script = installerScript(base)
    expect(script).not.toMatch(/MUI_(UN)?ICON/)
    expect(script).not.toContain('File "icon.ico"')
    expect(script).not.toContain('$INSTDIR\\icon.ico')
    expect(script).toContain('CreateShortcut "$DESKTOP\\Demo.lnk" "$RuntimeDir\\Airship Runtime.exe"')
  })

  it('wires icon.ico into the wizard, the shortcuts and the uninstall entry when present', () => {
    const script = installerScript({ ...base, hasIcon: true })
    expect(script).toContain('!define MUI_ICON "icon.ico"')
    expect(script).toContain('!define MUI_UNICON "icon.ico"')
    expect(script).toContain('  File "icon.ico"')
    expect(script).toContain('"$INSTDIR\\icon.ico"')
    expect(script).toContain('"DisplayIcon" "$INSTDIR\\icon.ico"')
  })
})

describe('extractWindowsIcon', () => {
  it('returns null when the archive has no icon.ico and writes it when present', () => {
    const dir = mkdtempSync(join(tmpdir(), 'airship-icon-'))
    const bare = join(dir, 'bare.airship')
    writeFileSync(bare, zipSync({ 'airship.json': new TextEncoder().encode('{}') }))
    expect(extractWindowsIcon(bare, dir)).toBeNull()

    const withIcon = join(dir, 'with-icon.airship')
    writeFileSync(withIcon, zipSync({ 'icon.ico': new Uint8Array([0, 0, 1, 0]) }))
    const target = extractWindowsIcon(withIcon, dir)
    expect(target).toBe(join(dir, 'icon.ico'))
    expect(readFileSync(target!).length).toBe(4)
  })
})
