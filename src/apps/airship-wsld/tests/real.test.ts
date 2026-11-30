import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { cleanWslcError, parseContainers, parseImages } from '../parse'
import { imageReference, containerName } from '../model'
import { emptyRunSpec, runArgs, runCommand, tryParseRun } from '../run'

/**
 * Gated on the real machine (the counterpart of the original RealWslc*IntegrationTests).
 *
 * The whole suite skips by default and only runs with `AIRSHIP_WSLD_INTEGRATION=1`.
 * It asks this machine's wslc.exe directly: read commands run freely; the single exception is the
 * `run -d --rm hello-world` line — --rm makes the container vanish on exit, and the test confirms
 * afterwards that no trace remains, leaving the machine as clean as before.
 *
 *   just wsld-real
 */

const ENABLED = process.env['AIRSHIP_WSLD_INTEGRATION'] === '1'
const EXE = process.env['AIRSHIP_WSLC_PATH'] ?? 'C:\\Program Files\\WSL\\wslc.exe'
const run = promisify(execFile)

interface Answer {
  code: number
  stdout: string
  stderr: string
}

async function wslc(args: string[]): Promise<Answer> {
  try {
    const out = await run(EXE, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
    return { code: 0, stdout: out.stdout, stderr: out.stderr }
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string }
    return { code: typeof e.code === 'number' ? e.code : -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
  }
}

const gated = ENABLED ? describe : describe.skip

gated('Real output of this machine\'s wslc', () => {
  it('CL-001 CL-022 the real list output is eaten by the parser, not one line more or less', async () => {
    expect(existsSync(EXE), `this machine has no ${EXE}`).toBe(true)

    const answer = await wslc(['list', '-a', '--format', 'json'])
    expect(answer.code, cleanWslcError(answer.stderr)).toBe(0)

    const lines = answer.stdout.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
    const containers = parseContainers(answer.stdout)
    expect(containers).toHaveLength(lines.length)
    expect(containers.every((c) => c.id.length > 0)).toBe(true)
    // the name takes the first entry of Names with the leading slash stripped; a row without a name is still addressable by ID
    for (const container of containers) {
      expect(containerName(container.names).length > 0 || container.id.length > 0).toBe(true)
    }
  }, 60_000)

  it('IM-001 IM-002 IM-007 the real images output is eaten, every image yields a reference', async () => {
    const answer = await wslc(['images', '--format', 'json'])
    expect(answer.code, cleanWslcError(answer.stderr)).toBe(0)

    const lines = answer.stdout.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
    const images = parseImages(answer.stdout)
    expect(images).toHaveLength(lines.length)
    for (const image of images) {
      // with a tag it reads repository:tag, without one it degrades to the ID — never <none>:<none>
      expect(imageReference(image).length).toBeGreaterThan(0)
      expect(imageReference(image)).not.toContain('<none>')
    }
  }, 60_000)

  it('WL-016 reading a nonexistent container: wslc\'s error washes down to one plain sentence', async () => {
    const answer = await wslc(['logs', '-n', '5', 'airship-没有这个容器'])
    expect(answer.code).not.toBe(0)

    const shown = cleanWslcError(answer.stderr)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown).toContain('错误代码')
    // the "file an issue" boilerplate sentence must not reach the UI
    expect(shown).not.toContain('如果此错误是意外错误')
  }, 60_000)

  it('WL-015 an already-stopped container reading nothing is normal, not a failure', async () => {
    const listed = await wslc(['list', '-a', '--format', 'json'])
    const containers = parseContainers(listed.stdout)
    const target = containers.find((c) => c.id.length > 0)
    if (!target) return // this machine has no container at all, so the case does not apply

    const answer = await wslc(['logs', '-n', '3', target.id])
    // measured: an exited container usually returns exit code 0 + empty output, and the UI says "no output"
    expect(answer.code, cleanWslcError(answer.stderr)).toBe(0)
  }, 60_000)

  it('RB-020 the real run -d --rm returns a 64-character container ID, vanishing on exit with no trace', async () => {
    // this machine usually only has the registry-prefixed hello-world (the bare name cannot pull through the wall), so ask the local list first
    const listed0 = await wslc(['images', '--format', 'json'])
    const local = parseImages(listed0.stdout)
      .map(imageReference)
      .find((ref) => ref.includes('hello-world'))
    const spec = emptyRunSpec()
    spec.image = local ?? 'hello-world'
    spec.detach = true
    spec.rm = true

    const answer = await wslc(runArgs(spec))
    expect(answer.code, cleanWslcError(answer.stderr)).toBe(0)
    const id = answer.stdout.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? ''
    expect(id, `the container ID wslc wrote back does not look like 64 hex chars: ${JSON.stringify(id)}`).toMatch(/^[0-9a-f]{64}$/i)

    // --rm's debt settles here: the finished hello-world must not still hang in the list
    const listed = await wslc(['list', '-a', '--format', 'json'])
    expect(parseContainers(listed.stdout).some((c) => c.id === id)).toBe(false)

    // the on-screen command matches the one handed to wslc segment for segment, and reading it back verbatim gives the same one (the real-machine version of RB-003/034)
    const display = runCommand(spec)
    const parsed = tryParseRun(display)
    expect(parsed).not.toBeNull()
    expect(runCommand(parsed!)).toBe(display)
  }, 120_000)

  it('RB-024 running a nonexistent image for real: stderr washes out to plain words, not boilerplate', async () => {
    const answer = await wslc(['run', '-d', 'airship-没有这个镜像:0'])
    expect(answer.code).not.toBe(0)
    const shown = cleanWslcError(answer.stderr)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown).not.toContain('如果此错误是意外错误')
  }, 60_000)
})
