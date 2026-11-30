import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installerScript, nsisText } from '../../../code/make-app-installer.mjs'
import { BACKEND_PHRASE } from '@airship/contract'
import { runtimeNotFound } from '../../cli/lib/installer.mjs'
import { REAL_APPS } from '../../runtime/tests/helpers/realApps'

/**
 * PK-031 ~ PK-035: the criteria readable in the NSIS script the app installer generator produces.
 *
 * A real install run and a real double-click on the shortcut belong to the machine walkthrough
 * (just app-installer airship-life-game); what is pinned here is the generator's pure-function output:
 * the runtime lookup order, the install location, the shortcut command line, the two sentences the
 * welcome page reads (wording verbatim from the contract layer), what uninstall takes away, and both
 * installers landing in ~/.airship without elevation.
 */

const REPO = join(__dirname, '..', '..', '..')
const game = REAL_APPS.find((m) => m.id === 'airship-life-game')!
const ffmpeg = REAL_APPS.find((m) => m.id === 'airship-ffmpeg')!

function scriptOf(meta: (typeof REAL_APPS)[number]): string {
  return installerScript({ id: meta.id, name: meta.name, version: '0.0.0-test' })
}

describe('the installer finds the runtime', () => {
  it('PK-031 runtime lookup runs in order; when nothing is found, read the sentence and refuse to install', () => {
    const script = scriptOf(game)
    // AIRSHIP_PATH first, the fixed directory after (the same directory convention as the runtime's install location)
    const envAt = script.indexOf('ReadEnvStr $0 "AIRSHIP_PATH"')
    const fixedAt = script.indexOf('$PROFILE\\.airship\\runtime')
    expect(envAt).toBeGreaterThan(-1)
    expect(fixedAt).toBeGreaterThan(envAt)
    // Both candidates are judged by whether airship.exe exists
    expect(script.match(/IfFileExists "\$0\\airship\.exe"/g)).toHaveLength(2)
    // Not found: both languages ride in (escaped and baked); the English side is what PK-031 quotes
    expect(script).toContain(nsisText(runtimeNotFound().en))
    expect(script).toContain(nsisText(runtimeNotFound().zh))
    const notFoundAt = script.indexOf('not_found:')
    expect(script.indexOf('Abort', notFoundAt)).toBeGreaterThan(notFoundAt)
  })
})

describe('what install leaves behind', () => {
  it('PK-032 the install location and the shortcut command line', () => {
    const script = scriptOf(game)
    expect(script).toContain('InstallDir "$PROFILE\\.airship\\apps\\airship-life-game"')
    expect(script).toContain('SetOutPath "$INSTDIR"')
    expect(script).toContain('File "airship-life-game.airship"')
    // Both target and argument quoted; the icon is the .ico stored at the package root (taken, never converted)
    expect(script).toContain(
      `CreateShortcut "$DESKTOP\\${game.name}.lnk" "$RuntimeDir\\airship.exe" '"$INSTDIR\\airship-life-game.airship"' "$INSTDIR\\icon.ico"`
    )
    expect(script).toContain('File "icon.ico"')
  })

  it('PK-033 the welcome page reads the install location; a package with a backend reads one capability sentence', () => {
    // The welcome page has only the location and backend sentences: both the app name and $INSTDIR are there
    const script = scriptOf(game)
    expect(script).toContain(nsisText(game.name))
    // Criterion literal: paired verbatim with the welcome-page sentence in src/cli/lib/installer.mjs
    expect(script).toContain('Installation directory: $INSTDIR')
    expect(script).not.toContain('它要的能力')
    expect(script).not.toContain('app.capabilities')

    // An archive whose root carries backend.js (hasBackend is read off the archive entries by the caller, PK-040):
    // one extra backend sentence, worded verbatim from the contract layer (PK-042 pairs it with the Chinese one)
    const backendScript = installerScript({ id: 'demo', name: 'Demo', version: '0.0.0-test', hasBackend: true })
    expect(backendScript).toContain(nsisText(BACKEND_PHRASE.en))
    expect(backendScript).not.toContain('它要的能力')
    // Without a backend neither language of the sentence is baked in
    expect(scriptOf(ffmpeg)).not.toContain(nsisText(BACKEND_PHRASE.en))
    expect(scriptOf(ffmpeg)).not.toContain(nsisText(BACKEND_PHRASE.zh))
  })
})

describe('installer prose ships in two tongues (PK-042)', () => {
  it('PK-042 every self-written sentence rides as a SimpChinese + English LangString pair', () => {
    const script = installerScript({ id: 'demo', name: 'Demo', version: '0.0.0-test', hasBackend: true })
    for (const name of ['WELCOME_TITLE', 'WELCOME_TEXT', 'NOT_FOUND']) {
      // Numeric lcid on purpose: these LangStrings sit before the !insertmacro MUI_LANGUAGE lines,
      // where the ${LANG_*} defines do not exist yet (makensis would fall them back to 1033)
      expect(script).toContain(`LangString ${name} 1033 `)
      expect(script).toContain(`LangString ${name} 2052 `)
    }
    // The defines point at the pairs, so the language dialog is what picks the wording
    expect(script).toContain('!define MUI_WELCOMEPAGE_TEXT "$(WELCOME_TEXT)"')
    expect(script).toContain('MessageBox MB_OK "$(NOT_FOUND)" /SD IDOK')
    // SimpChinese declared first: a silent run shows no dialog and speaks that default
    expect(script.indexOf('MUI_LANGUAGE "SimpChinese"')).toBeLessThan(script.indexOf('MUI_LANGUAGE "English"'))
    // The Chinese capability line is baked verbatim from the contract layer
    expect(script).toContain(nsisText(BACKEND_PHRASE.zh))

    // The runtime installer's own welcome page carries the same two-language shape
    const nsh = readFileSync(join(REPO, 'src', 'runtime', 'build', 'installer.nsh'), 'utf8')
    expect(nsh).toContain('LangString AIRSHIP_WELCOME_TITLE 2052')
    expect(nsh).toContain('LangString AIRSHIP_WELCOME_TEXT 2052')
    expect(nsh).toContain('!define MUI_WELCOMEPAGE_TEXT "$(AIRSHIP_WELCOME_TEXT)"')
  })
})

describe('what uninstall takes away', () => {
  it('PK-034 uninstall deletes the archive and keeps the data', () => {
    const script = scriptOf(game)
    const uninstall = script.slice(script.indexOf('Section "Uninstall"'))
    expect(uninstall).toContain(`Delete "$DESKTOP\\${game.name}.lnk"`)
    expect(uninstall).toContain('DeleteRegKey HKCU')
    expect(uninstall).toContain('RMDir /r "$INSTDIR"')
    // Settings and data live under data\<id> in the same tree: that path segment is unreadable in the whole script
    expect(script).not.toMatch(/\.airship\\data|%APPDATA%|\$APPDATA/i)
  })
})

describe('both installers land in ~/.airship and neither asks for admin', () => {
  it('PK-035 the app installer is per-user without elevation; the runtime one is per-user with a pinned directory', () => {
    const script = scriptOf(game)
    expect(script).toContain('RequestExecutionLevel user')
    expect(script).toContain('InstallDir "$PROFILE\\.airship\\apps\\airship-life-game"')
    // The app installer writes only to $INSTDIR (under $PROFILE\.airship\apps), never to Program Files
    expect(script).not.toMatch(/SetOutPath "\$PROGRAMFILES/)

    // The runtime installer: per-user + the single source of the fixed directory is customInit in installer.nsh
    const nsh = readFileSync(join(REPO, 'src', 'runtime', 'build', 'installer.nsh'), 'utf8')
    // The install-mode page's pre-function reassigns $INSTDIR (it reads this registry value first, falling back to the
    // default location when absent), so the same fixed path must also be written into the key the template reads —
    // otherwise the wizard reads out one directory and the files land in another
    const initMacro = nsh.match(/!macro customInit\r?\n([\s\S]*?)!macroend/i)
    expect(initMacro, 'no customInit macro found in installer.nsh').not.toBeNull()
    expect(initMacro![1]).toContain('StrCpy $INSTDIR "$PROFILE\\.airship\\runtime"')
    expect(initMacro![1]).toContain('WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$PROFILE\\.airship\\runtime"')
    // Install mode is forced to current user. NSIS macro names are case-insensitive: the two spellings
    // customInstallmode / customInstallMode in the template are the same macro, and defining it twice makes makensis
    // report "macro already exists", so exactly one definition may appear
    expect(nsh).toContain('StrCpy $isForceCurrentInstall "1"')
    expect(nsh.match(/!macro\s+custominstallmode\s*$/gim)).toHaveLength(1)
    const yml = readFileSync(join(REPO, 'src', 'runtime', 'electron-builder.yml'), 'utf8')
    expect(yml).toMatch(/perMachine: false/)
    expect(yml).toMatch(/allowToChangeInstallationDirectory: false/)
    // The runtime installer carries no app archives (no extraResources section at all)
    expect(yml).not.toContain('extraResources')
  })
})

describe('NSIS string escaping', () => {
  it('PK-033 quotes, newlines and $ all convert to NSIS form; baked-in wording does not drift', () => {
    expect(nsisText('a"b')).toBe('a$\\"b')
    expect(nsisText('a\nb')).toBe('a$\\nb')
    expect(nsisText('$0')).toBe('$$0')
    expect(nsisText('a\r\nb')).toBe('a$\\nb')
  })
})
