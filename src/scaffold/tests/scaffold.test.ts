import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'

/**
 * The scaffold must produce a project skeleton that runs straight through npm install:
 * placeholders fully replaced, files landing under the real id, bad directory names rejected loudly.
 * A real install and run (needs network) belongs to the tutorial's field test; this only checks the shape on disk.
 */

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..')
const SCAFFOLD = join(REPO, 'src', 'scaffold', 'index.mjs')

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [SCAFFOLD, ...args], { cwd, encoding: 'utf8' })
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}

describe('create-airship-app', () => {
  it('todo template: ordinary src/ shape, placeholders fully replaced, icon.ico in place with the template', () => {
    const work = mkdtempSync(join(tmpdir(), 'airship-scaffold-'))
    const res = run(['my-todo', '--template', 'todo'], work)
    expect(res.status, res.stderr).toBe(0)

    const srcDir = join(work, 'my-todo', 'src')
    expect(existsSync(srcDir), 'app files should land in src/').toBe(true)
    const appTs = readFileSync(join(srcDir, 'app.ts'), 'utf8')
    expect(appTs, 'app.ts writes no id: the source of truth is the root package.json name, injected into manifest.json at packing time').not.toMatch(/^\s*id:/m)
    expect(appTs).toContain("name: 'Todo List'")
    expect(appTs, 'not in the manifest').not.toMatch(/capabilities/)
    expect(existsSync(join(srcDir, 'backend.ts')), 'the backend entry lies flat at src/backend.ts by convention').toBe(true)
    expect(existsSync(join(srcDir, 'backend')), 'the backend is no longer a directory').toBe(false)
    expect(statSync(join(srcDir, 'icon.ico')).size, 'the bring-your-own shell icon ships with the template (PK-039)').toBeGreaterThan(1000)
    expect(existsSync(join(srcDir, 'icon.png')), 'the source image ships with the template (PK-004: icon.png only)').toBe(true)
    expect(existsSync(join(srcDir, 'icon.svg')), 'the template keeps no retired svg source image').toBe(false)

    // The id's source of truth: the root package.json name IS the id, and the version lives only there
    const pkg = JSON.parse(readFileSync(join(work, 'my-todo', 'package.json'), 'utf8'))
    expect(pkg.name).toBe('my-todo')
    expect(typeof pkg.version).toBe('string')
    // The four verbs are wrapped in scripts: authors run npm run, not npx
    expect(pkg.scripts).toMatchObject({ dev: 'airship dev', start: 'airship start', pack: 'airship pack', installer: 'airship installer' })
    expect(existsSync(join(srcDir, 'package.json')), 'no second package.json under src/').toBe(false)
    for (const file of walk(join(work, 'my-todo'))) {
      if (/\.(json|md|ts|tsx|js|css|html)$/.test(file)) {
        expect(readFileSync(file, 'utf8'), `no placeholder may remain in ${file}`).not.toMatch(/__APP_(ID|NAME)__/)
      }
    }
  })

  it('minimal template: the display name lands as the id (whether to change it is up to the user in src/app.ts), with a minimal backend', () => {
    const work = mkdtempSync(join(tmpdir(), 'airship-scaffold-'))
    const res = run(['ping'], work)
    expect(res.status, res.stderr).toBe(0)
    const appTs = readFileSync(join(work, 'ping', 'src', 'app.ts'), 'utf8')
    expect(appTs).toContain("name: 'ping'")
    expect(appTs, 'not in the manifest').not.toMatch(/capabilities/)
    expect(existsSync(join(work, 'ping', 'src', 'backend.ts')), 'minimal ships a backend too — the counter lives in its memory').toBe(true)
    expect(existsSync(join(work, 'ping', 'src', 'backend.js')), 'the backend entry has exactly one ts source').toBe(false)
    expect(existsSync(join(work, 'ping', 'src', 'icon.png')), 'minimal also carries the icon.png source image').toBe(true)
    // In the template it is named gitignore (npm pack never ships .gitignore); it must be renamed into place when the project lands
    const ignore = readFileSync(join(work, 'ping', '.gitignore'), 'utf8')
    const lines = new Set(ignore.split('\n').map((s) => s.trim().replace(/\/$/, '')))
    for (const entry of ['node_modules', 'dist-apps', 'release', '.airship-dev']) {
      expect(lines.has(entry), `.gitignore should ignore ${entry}`).toBe(true)
    }
  })

  it('a directory name that cannot be an id is rejected with the rule read back; a non-empty directory is not written into', () => {
    const work = mkdtempSync(join(tmpdir(), 'airship-scaffold-'))
    const bad = run(['我的应用'], work)
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('cannot be the app id')

    mkdirSync(join(work, 'taken'))
    writeFileSync(join(work, 'taken', 'note.txt'), 'content', 'utf8')
    const taken = run(['taken'], work)
    expect(taken.status).toBe(1)
    expect(taken.stderr).toContain('not an empty directory')

    const oldFlag = run(['x1', '--name', 'some-name'], work)
    expect(oldFlag.status, 'the display name is no longer a command-line flag').toBe(1)
    expect(oldFlag.stderr).toContain('Unrecognized argument: --name')
  })
})
