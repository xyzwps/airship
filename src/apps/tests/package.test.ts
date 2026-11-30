import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_ID_PATTERN,
  MANIFEST_NAME,
  SCHEMA_VERSION,
  WINDOWS_ICON_NAME,
  idShapeProblem,
  layoutProblems,
  manifestProblems,
  pack,
  referenceProblems
} from '../../../code/pack-app.mjs'
import { packPackage } from '@airship/cli/pack'
import { compileBackend, copyIcons } from '@airship/cli'
import { WINDOWS_ICON_NAME as CONTRACT_WINDOWS_ICON_NAME, PACKAGE_BACKEND_ENTRY } from '@airship/contract'
import { badAppId } from '@airship/contract'
import { APP_ID_PATTERN as CONTRACT_APP_ID_PATTERN } from '@airship/contract'
import { manifestProblems as registryManifestProblems } from '@airship/contract'
import { packageManifestProblems } from '@airship/contract'
import { REAL_APP_IDS, REAL_APPS, appSourceDir } from '../../runtime/tests/helpers/realApps'
import { DEFAULT_ENTRY } from '@airship/contract'
import { archiveEntryNames, readArchiveEntry, readArchiveText } from '../../runtime/main/services/packageArchive'
import { registerPackageAt } from '../../runtime/main/services/packageRegistry'
import { writeArchive } from '../../runtime/tests/helpers/packages'

/**
 * PK-001 ~ PK-007: the shape of one airship package on disk.
 *
 * The contract lives in src/apps/specs/package.md; its shadow lives here.
 * code/pack-app.mjs is now only a thin adapter over @airship/cli, and the judge is the single copy in
 * @airship/contract — the old setup ("Node cannot run this repo's TS, both sides write their own copy,
 * tests pin them equal") retired together with contract's dist.
 * The equalities against the legacy export names stay below, guarding against the adapter layer
 * ever copying a judge of its own again.
 *
 * All build artifacts land in the system temp dir, never inside the repo (AGENTS.md, machine facts).
 */

let work = ''

/** How the root source image looks in tests: pack time checks the name only, never the bytes, so a PNG signature suffices */
const ICON_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** The shell icon the app author ships: the ICO header is reserved-bytes 0 plus type 1 (single image); tests only need a valid shape */
const WINDOWS_ICON = Buffer.from([0, 0, 1, 0, 1, 0, 0, 0])

/** A good-enough build output dir: entry + icon + shell icon + one relatively-referenced asset */
function fixture(
  options?: { html?: string; icons?: string[]; extraFiles?: Record<string, string>; windowsIcon?: boolean }
): string {
  const dir = mkdtempSync(join(work, 'src-'))
  const html =
    options?.html ??
    [
      '<!doctype html>',
      '<html lang="zh-CN">',
      '  <head><link rel="stylesheet" href="assets/styles.css"></head>',
      '  <body><div id="root"></div><script type="module" src="assets/main.js"></script></body>',
      '</html>'
    ].join('\n')
  writeFileSync(join(dir, 'index.html'), html, 'utf8')
  for (const icon of options?.icons ?? ['icon.png']) writeFileSync(join(dir, icon), ICON_PNG)
  if (options?.windowsIcon !== false) writeFileSync(join(dir, WINDOWS_ICON_NAME), WINDOWS_ICON)
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'main.js'), 'console.log(1)', 'utf8')
  writeFileSync(join(dir, 'assets', 'styles.css'), 'body{margin:0}', 'utf8')
  for (const [name, text] of Object.entries(options?.extraFiles ?? {})) {
    const target = join(dir, name)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, text, 'utf8')
  }
  return dir
}

const goodManifest = {
  id: 'demo',
  name: 'Demo',
  description: 'a minimal package used to check the shape',
  schemaVersion: SCHEMA_VERSION,
  sdkVersion: '1.0.0'
}

function json(over?: Record<string, unknown>, drop?: readonly string[]): string {
  const m: Record<string, unknown> = { ...goodManifest, ...over }
  for (const key of drop ?? []) delete m[key]
  return JSON.stringify(m)
}

function outRoot(): string {
  const dir = mkdtempSync(join(work, 'out-'))
  return dir
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'airship-pack-'))
})

describe('A package is a self-describing archive; the file name is set by the id', () => {
  it('PK-001 an id failing the shape check gets the rule read back; packer and runtime judge the same one', () => {
    for (const bad of ['墨读', 'Life', 'a b', 'a%20b', 'a#b', '-demo', 'demo.v2', 'x'.repeat(33)]) {
      expect(manifestProblems({ ...goodManifest, id: bad }), `id ${JSON.stringify(bad)} should be rejected`).not.toEqual([])
    }
    for (const ok of ['a', 'life', 'gosper-gun', 'x'.repeat(32)]) {
      expect(manifestProblems({ ...goodManifest, id: ok }), `id ${ok} should be accepted`).toEqual([])
    }

    // The name the adapter layer exposes is the contract's own copy (only then is "verbatim identical" meaningful)
    expect(idShapeProblem('墨读')).toBe(badAppId('墨读'))
    expect(APP_ID_PATTERN.source).toBe(CONTRACT_APP_ID_PATTERN.source)
    const fromContract = registryManifestProblems('apps/墨读/app.ts', { id: '墨读', name: '墨读', description: '' }, [])
    expect(fromContract).toEqual([`apps/墨读/app.ts: ${badAppId('墨读')}`])

    // All eight existing app ids pass this check
    for (const meta of REAL_APPS) expect(APP_ID_PATTERN.test(meta.id), `${meta.id} should fit the shape`).toBe(true)
  })

  it('PK-002 a missing manifest or invalid JSON fails and names it; no half-built output is written', () => {
    const src = fixture()
    const out = outRoot()

    // Criterion literal: paired verbatim with the missing-manifest wording in src/cli/lib/pack.mjs
    expect(() => pack({ srcDir: src, outRoot: out })).toThrow(/manifest\.json is missing/)
    expect(() => pack({ srcDir: src, outRoot: out, manifestText: '{ id:' })).toThrow(/manifest\.json failed to parse/)
    expect(readdirSync(out), 'the output root must not contain a half-built package').toEqual([])

    // Failure leaves no trace and never touches an already-built old package: an entry pointing at a name
    // that is not in the package is just as loud a failure
    const first = pack({ srcDir: fixture(), outRoot: out, manifestText: json() })
    const before = readdirSync(out)
    const beforeHtml = readArchiveText(first.file, DEFAULT_ENTRY)
    expect(() => pack({ srcDir: fixture(), outRoot: out, manifestText: json({ entry: 'page.html' }) })).toThrow(
      /the package has no entry file page\.html/
    )
    const bad = fixture({ html: '<script src="https://cdn.example/app.js"></script>' })
    expect(() => pack({ srcDir: bad, outRoot: out, manifestText: json() })).toThrow(/package failed the shape check/)
    expect(readdirSync(out), 'the output root still holds only the old package').toEqual(before)
    expect(readArchiveText(first.file, DEFAULT_ENTRY), 'not one byte of the old package entry document changed').toBe(beforeHtml)
    expect(readdirSync(out).some((n) => /\.airship\.(tmp|prev)-/.test(n)), 'no half-built leftovers allowed').toBe(false)
  })

  it('PK-003 a package format out of step with the tier the runtime recognizes is refused; a missing sdkVersion is refused too', () => {
    expect(manifestProblems({ ...goodManifest, schemaVersion: 2 })).toContain(
      `manifest schemaVersion: only ${SCHEMA_VERSION} is recognized, got 2 (if the package format is out of step with the runtime, align the runtime first instead of forcing the install)`
    )

    const noSdk = manifestProblems(JSON.parse(json(undefined, ['sdkVersion'])))
    expect(noSdk.some((p: string) => p.includes('sdkVersion')), noSdk.join('\n')).toBe(true)
  })
})

describe('The manifest states only facts about the app itself', () => {
  it('PK-004 the icon is a file, not a field: the fields are refused, and so are a missing source image or a stale format', () => {
    expect(manifestProblems({ ...goodManifest, iconPath: 'icon.png' })[0]).toContain('the icon is the file at the package root')
    expect(manifestProblems({ ...goodManifest, order: 3 })[0]).toContain('display order is the runtime')

    const none = layoutProblems({ fileNames: ['index.html'], manifest: goodManifest })
    expect(none[0]).toBe('the package is missing its icon icon.png: the root source image is that one png')

    // The source-image name is pinned to icon.png, so "more than one" is impossible; retired formats (the svg batch) are named and refused
    const stale = layoutProblems({ fileNames: ['index.html', 'icon.png', 'icon.svg'], manifest: goodManifest })
    expect(stale[0]).toBe('the package carries an unrecognized source-image format: icon.svg — the source image is icon.png only (icon.ico is the shell icon, not a source image)')
    expect(layoutProblems({ fileNames: ['index.html', 'icon.webp'], manifest: goodManifest })[0]).toContain(
      'unrecognized source-image format: icon.webp'
    )

    // The shipped icon.ico (PK-036) is not a source image: sitting next to icon.png at the root is the normal shape
    expect(layoutProblems({ fileNames: ['index.html', 'icon.png', 'icon.ico'], manifest: goodManifest })).toEqual([])
  })

  it('PK-005 keys the runtime does not recognize and values that make no sense are both named down to the field and what was received', () => {
    expect(manifestProblems({ ...goodManifest, author: 'someone' })).toContain(
      'the manifest has a key the runtime does not recognize: "author" (typo, or the package format is out of step with the runtime)'
    )
    expect(manifestProblems({ ...goodManifest, name: '  ' })).toContain('manifest name must be a non-empty string, got "  "')
    expect(manifestProblems({ ...goodManifest, defaultWidth: 'wide' })).toContain(
      'manifest defaultWidth must be a positive integer of pixels, got "wide"'
    )
  })
})

describe('The source image at the app directory root is png only', () => {
  it('AP-002 a retired source-image format left behind makes the icon-copy step refuse by name, writing no bytes to the output', () => {
    const appDir = mkdtempSync(join(work, 'appdir-'))
    writeFileSync(join(appDir, 'icon.svg'), '<svg/>', 'utf8')
    writeFileSync(join(appDir, WINDOWS_ICON_NAME), WINDOWS_ICON)
    const built = mkdtempSync(join(work, 'built-'))

    // Criterion literal: paired verbatim with the refusal wording in src/cli/lib/app-pipeline.mjs (copyIcons)
    expect(() => copyIcons(appDir, built)).toThrow(/only icon\.png counts as the source image.*icon\.svg/)
    expect(readdirSync(built), 'a refusal must not leave a half-copied icon behind').toEqual([])

    // Swapping in icon.png makes the copy work: the source image and the author's shell icon both land in the output dir
    const fixed = mkdtempSync(join(work, 'appdir-'))
    writeFileSync(join(fixed, 'icon.png'), ICON_PNG)
    writeFileSync(join(fixed, WINDOWS_ICON_NAME), WINDOWS_ICON)
    copyIcons(fixed, built)
    expect(readdirSync(built).sort()).toEqual(['icon.ico', 'icon.png'])
  })
})

describe('The bundled backend program enters the package by convention', () => {
  it('PK-040 with backend.ts in the app directory the package root has compiled backend.js; without it the package quietly omits it', async () => {
    const appDir = mkdtempSync(join(work, 'app-'))
    writeFileSync(join(appDir, 'backend.ts'), "import { pong } from './ping'\nprocess.parentPort.postMessage({ ready: pong() })\n", 'utf8')
    writeFileSync(join(appDir, 'ping.ts'), "export const pong = () => 'pong'\n", 'utf8')
    const srcDir = fixture()
    await compileBackend(appDir, srcDir)
    const js = readFileSync(join(srcDir, PACKAGE_BACKEND_ENTRY), 'utf8')
    expect(js, 'the local import is bundled into the same single file').toContain('pong')
    expect(js, 'what ships in the package is compiled JS: no relative ESM imports left').not.toMatch(/from ['"]\.\//)

    const out = outRoot()
    const packed = pack({ srcDir, outRoot: out, manifestText: json() })
    expect(archiveEntryNames(packed.file), 'the package root has that entry').toContain(PACKAGE_BACKEND_ENTRY)
    expect(JSON.parse(readArchiveText(packed.file, MANIFEST_NAME)), 'no manifest key expresses it').not.toHaveProperty('backend')

    // No entry means no backend: an app directory without the file ships a package without backend.js
    const plain = fixture()
    await compileBackend(mkdtempSync(join(work, 'empty-')), plain)
    const out2 = outRoot()
    const plainPacked = pack({ srcDir: plain, outRoot: out2, manifestText: json() })
    expect(archiveEntryNames(plainPacked.file), 'with no backend entry the package root must not gain one').not.toContain(PACKAGE_BACKEND_ENTRY)

    // A manifest still writing a backend key: the field is no longer allowed, so it is refused as an unknown key
    expect(manifestProblems({ ...goodManifest, backend: 'backend.js' })[0]).toContain('does not recognize')
  })

  it('PK-041 with both backend.ts and backend.js present, build time fails loudly', async () => {
    const appDir = mkdtempSync(join(work, 'app-'))
    writeFileSync(join(appDir, 'backend.ts'), 'x', 'utf8')
    writeFileSync(join(appDir, 'backend.js'), 'x', 'utf8')
    await expect(compileBackend(appDir, mkdtempSync(join(work, 'built-')))).rejects.toThrow(
      'exactly one backend entry: both backend.ts and backend.js exist — keep one; this file organizes its own directory'
    )
  })
})

describe('Things inside a package may only reference each other within the package', () => {
  it('PK-006 external and out-of-bounds references are read out one by one, inline ones pass', () => {
    const blocked = [
      '<script src="http://cdn.example/app.js"></script>',
      '<script src="https://cdn.example/app.js"></script>',
      '<link href="//cdn.example/app.css">',
      '<script src="/assets/main.js"></script>',
      '<script src="../outside/main.js"></script>'
    ]
    for (const html of blocked) {
      const problems = referenceProblems(html)
      expect(problems.length, `should be blocked: ${html}`).toBe(1)
    }

    const allowed = referenceProblems('<script src="data:text/javascript,alert(1)"><a href="#top">x</a>')
    expect(allowed).toEqual([])

    // Blocked, yet still packable: swap the external link for an inline one and the package builds
    const src = fixture({ html: '<script src="data:text/javascript,void 0"></script><link href="assets/styles.css">' })
    const out = outRoot()
    const { file } = pack({ srcDir: src, outRoot: out, manifestText: json() })
    // The product is one archive file, not a directory: the entry names are the in-package paths
    expect(statSync(file).isFile(), 'the package is a single <id>.airship file').toBe(true)
    const entries = archiveEntryNames(file)
    expect(entries).toContain(MANIFEST_NAME)
    expect(entries, 'the built assets and the icon must all be inside the archive').toEqual(expect.arrayContaining(['index.html', 'icon.png', 'assets/main.js']))
    expect(readArchiveText(file, 'assets/main.js')).toContain('console.log')
    expect(JSON.parse(readArchiveText(file, MANIFEST_NAME) ?? '{}').id).toBe('demo')
  })

  it('PK-007 a refused registration writes not a single byte to disk', () => {
    // Registration is a read-only judgement: an invalid archive is refused, bytes and directory listing unchanged, no writes however many failures
    const dir = mkdtempSync(join(work, 'reg-'))
    const listing = readdirSync(dir)

    const broken = writeArchive(join(dir, 'demo.airship'), {
      [MANIFEST_NAME]: '{ broken',
      'icon.png': '\u0089PNG\r\n\u001a\n'
    })
    const brokenBytes = readFileSync(broken)
    const missingEntry = writeArchive(join(dir, 'noentry.airship'), {
      [MANIFEST_NAME]: json({ id: 'noentry', entry: 'page.html' }),
      'icon.png': '\u0089PNG\r\n\u001a\n'
    })
    const missingBytes = readFileSync(missingEntry)

    const first = registerPackageAt(broken)
    expect(first.pkg).toBeUndefined()
    expect(first.problems.join('\n')).toContain('failed to parse')
    const second = registerPackageAt(missingEntry)
    expect(second.pkg).toBeUndefined()
    expect(second.problems.join('\n')).toContain('the package has no entry file page.html')

    // Refused once more: still writes nothing
    registerPackageAt(broken)
    registerPackageAt(missingEntry)
    expect(readFileSync(broken).equals(brokenBytes), 'the broken-manifest archive kept its bytes').toBe(true)
    expect(readFileSync(missingEntry).equals(missingBytes), 'the missing-entry archive kept its bytes').toBe(true)
    expect(readdirSync(dir).sort()).toEqual([...listing, 'demo.airship', 'noentry.airship'].sort())
    expect(readdirSync(dir).some((n) => /\.airship\.(tmp|prev)-/.test(n)), 'no leftovers allowed').toBe(false)
  })
})

describe('The Windows shell icon that ships at the package root', () => {
  it('PK-036 icon.ico from the app directory lands at the package root verbatim; packing converts nothing, the installer only takes', () => {
    // The constant must be the same name in both places: the packer moves it, the runtime and the installer read it
    expect(WINDOWS_ICON_NAME).toBe(CONTRACT_WINDOWS_ICON_NAME)

    const src = fixture()
    const out = outRoot()
    const { file } = pack({ srcDir: src, outRoot: out, manifestText: json() })
    expect(archiveEntryNames(file), 'the package root must hold the shell icon').toContain(WINDOWS_ICON_NAME)
    // Moved verbatim: the bytes inside the package match the app-directory file exactly — no conversion exists at pack time
    expect([...readArchiveEntry(file, WINDOWS_ICON_NAME)!]).toEqual([...readFileSync(join(src, WINDOWS_ICON_NAME))])

    // All eight app directories ship that multi-size ico: a missing one fails pack time, and the test shouts it from here first
    for (const id of REAL_APP_IDS) {
      const p = join(appSourceDir(id), WINDOWS_ICON_NAME)
      expect(existsSync(p), `src/apps/${id} is missing ${WINDOWS_ICON_NAME}`).toBe(true)
      const bytes = readFileSync(p)
      // The first two ICO header slots: reserved bytes 0, then type 1 (single image)
      expect([...bytes.subarray(0, 4)], `${id}'s icon.ico header should declare a single image`).toEqual([0, 0, 1, 0])
      expect(bytes.length, `${id}'s multi-size ico should not be an empty shell`).toBeGreaterThan(1000)
    }

    // No icon-conversion step exists anywhere in the repo: the scripts, the recipe and the dependency all retired with this contract;
    // the installer and the repo driver merely take the in-package copy
    const REPO = join(__dirname, '..', '..', '..')
    for (const gone of ['code/app-ico.py', 'code/make-ico.py', 'code/make-icons.py']) {
      expect(existsSync(join(REPO, gone)), `${gone} should have retired with this contract`).toBe(false)
    }
    expect(readFileSync(join(REPO, 'justfile'), 'utf8'), 'just no longer carries an icon recipe').not.toMatch(/^icon:$/m)
    expect(
      JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).devDependencies,
      'the SVG-conversion dependency is gone too'
    ).not.toHaveProperty('@resvg/resvg-js')
    const installer = readFileSync(join(REPO, 'src', 'cli', 'lib', 'installer.mjs'), 'utf8')
    expect(installer, 'the installer takes the in-package icon.ico').toContain(WINDOWS_ICON_NAME)
    expect(installer, 'the installer converts no icons').not.toContain('Resvg')
    expect(readFileSync(join(REPO, 'code', 'make-app-installer.mjs'), 'utf8'), 'the repo driver only takes it too').not.toContain(
      'Resvg'
    )
  })

  it('PK-039 a missing author-shipped icon.ico fails loudly; once added it lands at the root and is not a second icon', () => {
    const src = fixture({ windowsIcon: false })
    const out = outRoot()
    expect(() => packPackage({ srcDir: src, outRoot: out, manifestText: json() })).toThrow(
      'no icon.ico at the package root: the shell icon for the taskbar and the shortcut is read from disk as a real .ico'
    )
    expect(readdirSync(out), 'a missing icon means no archive is produced at all').toEqual([])

    writeFileSync(join(src, WINDOWS_ICON_NAME), WINDOWS_ICON)
    const { file } = packPackage({ srcDir: src, outRoot: out, manifestText: json() })
    expect(archiveEntryNames(file)).toContain(WINDOWS_ICON_NAME)
    expect([...readArchiveEntry(file, WINDOWS_ICON_NAME)!.subarray(0, 4)]).toEqual([0, 0, 1, 0])
    // icon.ico is not a second icon: the root still holds only the one source image, and registration accepts this package
    const registered = registerPackageAt(file)
    expect(registered.problems, 'a package with an author-shipped icon.ico should register fine').toEqual([])
  })
})
