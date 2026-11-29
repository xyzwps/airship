import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { targetsFor, type WindowRef } from '../main/services/routing'

/**
 * Windowing buys isolation; this verifies its two hard rules:
 *   1. events are delivered only to the owning window (routing is the very logic windows.ts calls);
 *   2. the renderer cannot reach ipcRenderer, so it cannot send cross-window messages itself.
 * The runtime has no window of its own — the registry only contains apps.
 */

const WINDOWS: WindowRef[] = [
  { contentsId: 1, owner: 'airship-dago' },
  { contentsId: 2, owner: 'airship-ffmpeg' },
  { contentsId: 3, owner: 'airship-reader' },
  { contentsId: 4, owner: 'airship-ffmpeg' } // same app reopened (there should never be two, but the routing rule must still hold)
]

describe('event routing', () => {
  it("BR-010 one app's events never reach another app's windows", () => {
    expect(targetsFor('airship-ffmpeg', WINDOWS)).toEqual([2, 4])
    expect(targetsFor('airship-ffmpeg', WINDOWS)).not.toContain(3)
    expect(targetsFor('airship-reader', WINDOWS)).toEqual([3])
    expect(targetsFor('airship-dago', WINDOWS)).toEqual([1])
  })

  it('BR-010b unknown owner returns empty: events are dropped, never broadcast as a fallback', () => {
    // The app window is already closed; broadcasting would send its transcode progress to others — unacceptable
    expect(targetsFor('airship-s3', WINDOWS)).toEqual([])
  })
})

describe('the renderer cannot reach ipcRenderer', () => {
  const preloadSource = readFileSync(join(__dirname, '..', 'preload', 'index.ts'), 'utf8')

  it('BR-009 ipcRenderer is never exposed wholesale', () => {
    // A write-up like exposeInMainWorld('x', ipcRenderer) would make isolation meaningless
    expect(preloadSource).not.toMatch(/exposeInMainWorld\(\s*['"][^'"]+['"]\s*,\s*ipcRenderer\s*\)/)
  })

  it('BR-009b the bridge exposes only the airship surface; events use a single channel', () => {
    expect(preloadSource).toMatch(/exposeInMainWorld\('airship',\s*bridge\)/)
    // With the launcher retired there is no second app surface. The only other exposure is
    // the shot-mode tooling hook, and it must stay behind the shotMode gate — absent on normal startup.
    const exposures = [...preloadSource.matchAll(/exposeInMainWorld\(\s*'([^']+)'/g)].map((m) => m[1])
    expect(exposures).toEqual(['airship', '__airshipShot'])
    expect(preloadSource).toMatch(/if \(shotMode\) \{\s*\n\s*contextBridge\.exposeInMainWorld\('__airshipShot'/)
    expect(preloadSource).not.toContain('airshipShell')
    expect(preloadSource).toContain("ipcRenderer.on('airship:event'")
  })

  it('BR-012 drag-and-drop paths go only through webUtils; this side of the bridge does not reach the main process', () => {
    // The implementation is one line: webUtils.getPathForFile computed in place. Once it
    // becomes ipcRenderer.invoke, "just reading the name of an object the browser already
    // gave you" turns into a channel that needs a gate.
    expect(preloadSource).toMatch(/pathFor:\s*\(file: File\) => webUtils\.getPathForFile\(file\)/)
    const ipcSource = readFileSync(join(__dirname, '..', 'main', 'ipc.ts'), 'utf8')
    expect(ipcSource, 'the main process must not register this channel').not.toMatch(/pathFor|files:/)
  })
})
