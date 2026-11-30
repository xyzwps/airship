// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import {
  commands,
  imagesNdjson,
  makeFake,
  mountWsld,
  tap,
  unmountAll,
  type JobCall,
  type JobCtl,
} from './support'
import type { Mount } from '@airship/sdk/testing'
import type { TestAirship } from '@airship/sdk/testing'
import { imageReference, imageIsTagged } from '../model'
import { parseImages } from '../parse'
import { tokenize } from '../run'

/**
 * The UI half of the RB booklet: the Compose page's form, copy/read-back, in-place execution and history.
 *
 * The command line is read from `commands(fake)`, the words from the UI text; the pure assembly/parsing
 * checks live on the other leg, in run-args.test.tsx.
 */

const CID = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

interface Held {
  call: JobCall
  ctl: JobCtl
}

function stage(setup: { wslc?: string | null } = {}) {
  const held: Held[] = []
  const fake = makeFake({
    wslc: setup.wslc,
    run: (args) => {
      if (args[0] === 'images') return { stdout: imagesNdjson() }
      return { stdout: '' }
    },
    start: (call, ctl) => {
      held.push({ call, ctl })
    }
  })
  return { fake, held }
}

/** Open the app and land on the "Compose" page */
async function openRun(fake: TestAirship): Promise<Mount> {
  const m = await mountWsld(fake)
  await m.settle()
  await tap(m, 'tab-compose')
  await m.settle()
  return m
}

const cmdLine = (m: Mount): string => (m.field('compose-cmd') as HTMLElement).textContent ?? ''

const value = (m: Mount, name: string): string => (m.field(name) as HTMLInputElement).value

const isDisabled = (m: Mount, name: string): boolean => (m.field(name) as HTMLButtonElement).disabled

/** When several rows share one label, pick the n-th box: findField only knows the first, row-number checks must reach in themselves */
async function typeAt(m: Mount, ariaLabel: string, index: number, text: string): Promise<void> {
  const el = m.container.querySelectorAll<HTMLInputElement>(`[aria-label="${ariaLabel}"]`)[index]
  if (!el) throw new Error(`No box #${index + 1} with aria-label "${ariaLabel}" on screen`)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await m.settle()
}

/** The n-th box sharing one label (a row-number check must be able to point at the exact row) */
function valueAt(m: Mount, ariaLabel: string, index: number): string {
  const el = m.container.querySelectorAll<HTMLInputElement>(`[aria-label="${ariaLabel}"]`)[index]
  if (!el) throw new Error(`No box #${index + 1} with aria-label "${ariaLabel}" on screen`)
  return el.value
}

const rowsOf = (m: Mount, ariaLabel: string): number =>
  m.container.querySelectorAll(`[aria-label="${ariaLabel}"]`).length

afterEach(() => unmountAll())

describe('The command grows as the form is filled', () => {
  it('RB-001 the first glance at the page already shows a command', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    expect(cmdLine(m)).toBe('wslc run -d')
    expect((m.field('compose-detach') as HTMLInputElement).checked).toBe(true)
  })

  it('RB-002 editing a field moves exactly that segment of the command', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    expect(cmdLine(m)).toBe('wslc run -d nginx')
    await tap(m, 'compose-detach')
    expect(cmdLine(m)).toBe('wslc run nginx')
    await m.type('Container name (--name)', 'web')
    expect(cmdLine(m)).toBe('wslc run --name web nginx')
  })

  it('RB-003 the displayed command and the one handed to wslc match segment for segment', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await m.type('Container name (--name)', 'my web')
    await tap(m, 'compose-copy')
    expect(m.clipboard.text).toBe(cmdLine(m))
    await tap(m, 'compose-run')
    const displayed = tokenize(cmdLine(m))
    expect(['wslc', ...held[0]!.call.args]).toEqual(displayed)
  })

  it('RB-050 long-tail options pass through verbatim, unvalidated, before the image', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await m.type('Extra arguments (appended verbatim)', '--mount type=bind,source=/x,target=/y --cidfile /tmp/id')
    expect(m.field('compose-issues')).toBeNull()
    const line = cmdLine(m)
    expect(line).toContain('--mount type=bind,source=/x,target=/y --cidfile /tmp/id')
    expect(line.indexOf('--cidfile')).toBeLessThan(line.indexOf('nginx'))
  })
})

describe('The validation gate', () => {
  it('RB-008 with an empty image the copy button is greyed out outright', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    expect(m.text()).toContain('Still missing before this can run:')
    expect(m.text()).toContain('Image must not be empty — at least one image is required.')
    expect(isDisabled(m, 'compose-copy')).toBe(true)
    expect(isDisabled(m, 'compose-run')).toBe(true)
  })

  it('RB-009 several problems are listed all at once, each with its row number', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-add-port')
    await m.type('Host port', '8080') // only the container port is missing: a fully blank row counts as no row at all, and no row number can be reported
    await tap(m, 'compose-add-env')
    await tap(m, 'compose-add-env')
    await typeAt(m, 'Variable name', 1, 'A=B')
    expect(m.text()).toContain('Port row 1: container port must not be empty.')
    expect(m.text()).toContain('Environment row 2: variable name must not be empty or contain =.')
    const block = m.field('compose-issues') as HTMLElement
    expect(block.textContent).toContain('Still missing before this can run:')
  })

  it('RB-010 fix the problems and the gate opens again', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-add-port')
    await m.type('Host port', '8080')
    expect(isDisabled(m, 'compose-copy')).toBe(true)
    await m.type('Container port', '80')
    expect(m.field('compose-issues')).toBeNull()
    expect(isDisabled(m, 'compose-copy')).toBe(false)
    expect(isDisabled(m, 'compose-run')).toBe(false)
  })

  it('RB-011 a value that is not a port is echoed back into the message', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-add-port')
    await m.type('Container port', 'abc')
    expect(m.text()).toContain('Port row 1: abc does not look like a port (use 8080 or 8000-8010).')
  })
})

describe('In-place execution', () => {
  it('RB-020 a background run yields the container ID', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'hello-world')
    await tap(m, 'compose-run')
    expect(held[0]!.call.args).toEqual(['run', '-d', 'hello-world'])
    held[0]!.ctl.chunk('stdout', `${CID}\n`)
    held[0]!.ctl.exit()
    await m.settle()
    expect(m.text()).toContain(CID)
    expect(m.text()).toContain(`Container ${CID} is running; check the Containers page.`)
  })

  it('RB-021 unchecking background streams container output line by line into the box', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-detach')
    await tap(m, 'compose-run')
    held[0]!.ctl.chunk('stdout', '第一条\n第二')
    await m.settle()
    expect(m.text()).toContain('第一条')
    held[0]!.ctl.chunk('stdout', '条\n')
    await m.settle()
    expect(m.text()).toContain('第二条')
    held[0]!.ctl.exit()
    await m.settle()
    // The foreground run finished: no "container is running" claim — that sentence belongs to the background mode only
    expect(m.field('compose-notice')).toBeNull()
  })

  it('RB-022 while executing, a second trigger is not let through', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    expect(m.text()).toContain('Executing…')
    expect(isDisabled(m, 'compose-run')).toBe(true)
    await tap(m, 'compose-run')
    expect(held).toHaveLength(1)
    expect(countRuns(fake)).toBe(1)
  })

  it('RB-023 the kill message says whose process was killed', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    held[0]!.ctl.chunk('stdout', '已经打出来的半段\n')
    await m.settle()
    await tap(m, 'compose-kill')
    expect(m.text()).toContain('The wslc process was killed; a container running in the foreground may have exited with it — check the Containers page.')
    expect(m.text()).toContain('已经打出来的半段')
  })

  it('RB-024 on failure the wslc error is shown verbatim, boilerplate stripped', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', '不存在的镜像名')
    await tap(m, 'compose-run')
    held[0]!.ctl.chunk('stderr', '错误：无法解析镜像名 不存在的镜像名\n如果此错误是意外错误，请考虑搜索现有问题或新建。\n')
    held[0]!.ctl.exit({ code: 1 })
    await m.settle()
    expect(m.text()).toContain('错误：无法解析镜像名 不存在的镜像名')
    expect(m.text()).not.toContain('如果此错误是意外错误')
  })

  it('RB-025 the clipboard holds exactly the command on screen', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-copy')
    expect(m.clipboard.text).toBe(cmdLine(m))
    expect(m.text()).toContain('Command copied to the clipboard.')
  })

  it('RB-027 the failure is only reported when the copy really failed', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    m.clipboard.failWith = '剪贴板被别的进程占用'
    await tap(m, 'compose-copy')
    expect(m.text()).toContain('Copying to the clipboard failed; select the command text by hand.')
  })

  it('RB-051 the output box is plain text and speaks emptiness before any run', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    expect(m.text()).toContain('After a run, the wslc output shows up here.')
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    held[0]!.ctl.chunk('stdout', '普通一行，没有着色也没有解析\n')
    await m.settle()
    expect(m.text()).not.toContain('After a run, the wslc output shows up here.')
    expect(m.field('compose-output')!.tagName).toBe('PRE')
  })

  it('RB-052 kill only kills the wslc this app started', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    const kill = m.field('compose-kill') as HTMLButtonElement
    expect(kill.title).toBe('Kill the wslc process (containers already running in the background are not stopped by this; manage them on the Containers page)')
  })
})

describe('Reading back an existing command', () => {
  it('RB-028 all four spellings are accepted', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    const variants = [
      'wslc run -d nginx',
      'wslc.exe run -d nginx',
      'C:\\tools\\wslc.exe run -d nginx',
      'c:\\Tools\\WSLC.EXE container run -d nginx'
    ]
    for (const line of variants) {
      m.clipboard.text = line
      await tap(m, 'compose-import')
      expect(value(m, 'compose-image')).toBe('nginx')
      expect(m.text()).toContain('Command read back from the clipboard; keep editing it in the form.')
    }
  })

  it('RB-029 anything that is not wslc run is rejected, leaving the form untouched', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'keepme')
    for (const line of ['docker run nginx', 'wslc', 'wslc ps -a']) {
      m.clipboard.text = line
      await tap(m, 'compose-import')
      expect(m.text()).toContain('This is not a wslc run command, so it cannot be read back.')
      expect(value(m, 'compose-image')).toBe('keepme')
    }
  })

  it('RB-030 a clipboard with no text gets its own sentence', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    m.clipboard.text = '   '
    await tap(m, 'compose-import')
    expect(m.text()).toContain('No text on the clipboard — copy a wslc run command first.')
  })

  it('RB-031 fields read back land in their right places and the command follows immediately', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    m.clipboard.text =
      'wslc run -d --name web -p 8080:80/udp -p 127.0.0.1:53:53 -v C:\\data:/app:ro -e MODE=fast --pull never nginx sleep infinity'
    await tap(m, 'compose-import')
    expect(value(m, 'compose-name')).toBe('web')
    expect(rowsOf(m, 'Host port')).toBe(2)
    expect(value(m, 'compose-protocol-1')).toBe('udp')
    expect(valueAt(m, 'Bind IP', 1)).toBe('127.0.0.1')
    expect((m.field('compose-read-only-1') as HTMLInputElement).checked).toBe(true)
    expect(value(m, 'compose-pull-policy')).toBe('never')
    expect(cmdLine(m)).toContain('-p 127.0.0.1:53:53')
    expect(cmdLine(m)).toContain('sleep')
  })

  it('RB-032 unrecognized options travel whole, values included, into "Extra arguments"', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    m.clipboard.text = 'wslc run --gpus all --dns 8.8.8.8 --ulimit nofile=1024:2048 nginx'
    await tap(m, 'compose-import')
    expect(value(m, 'compose-extra')).toBe('--gpus all --dns 8.8.8.8 --ulimit nofile=1024:2048')
    expect(cmdLine(m)).toContain('--gpus all')
  })

  it('RB-033 drive-letter colons and space-containing values both read back', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    m.clipboard.text = 'wslc run -e "A=b c" -v C:\\data:/app:ro nginx'
    await tap(m, 'compose-import')
    expect(value(m, 'compose-vol-source-1')).toBe('C:\\data')
    expect(value(m, 'compose-vol-target-1')).toBe('/app')
    expect((m.field('compose-read-only-1') as HTMLInputElement).checked).toBe(true)
    const env = m.container.querySelectorAll<HTMLInputElement>('[aria-label="Variable value"]')[0]
    expect(env?.value).toBe('b c')
  })

  it('RB-034 display → read back → display again leaves the result unchanged', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-rm')
    await m.select('Pull policy (--pull)', 'always')
    await m.type('Container name (--name)', 'web')
    await tap(m, 'compose-add-port')
    await m.type('Host port', '8080')
    await m.type('Container port', '80')
    await m.type('Arguments', 'sleep infinity')
    const before = cmdLine(m)
    m.clipboard.text = before
    await tap(m, 'compose-import')
    expect(cmdLine(m)).toBe(before)
  })

  it('RB-035 when nothing is picked it shows "Default (pull only if missing)" and the command carries no --pull', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    const select = m.field('compose-pull-policy') as HTMLSelectElement
    expect(select.value).toBe('')
    expect(select.selectedOptions[0]?.textContent).toBe('Default (pull only if missing)')
    expect(cmdLine(m)).not.toContain('--pull')
  })

  it('RB-036 picking never grows --pull never onto the command', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await m.select('Pull policy (--pull)', 'never')
    expect(cmdLine(m)).toContain('--pull never')
  })

  it('RB-037 reading back a command with --pull missing moves that field too', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    m.clipboard.text = 'wslc run --pull missing nginx'
    await tap(m, 'compose-import')
    expect(value(m, 'compose-pull-policy')).toBe('missing')
    expect(cmdLine(m)).toContain('--pull missing')
  })
})

describe('Candidates and a missing wslc', () => {
  it('RB-038 candidates use full references from wslc images', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    const expected = parseImages(imagesNdjson())
      .filter(imageIsTagged)
      .map(imageReference)
    const options = Array.from(m.container.querySelectorAll<HTMLOptionElement>('#wsld-run-images option')).map(
      (o) => o.value
    )
    expect(options).toEqual(expect.arrayContaining(expected))
    expect(commands(fake)).toContain('wslc images --format json')
  })

  it('RB-039 without wslc this page stays fully usable; only in-place execution mentions it', async () => {
    const fake = makeFake({ wslc: null })
    const m = await openRun(fake)
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    await m.type('Image', 'nginx')
    expect(cmdLine(m)).toBe('wslc run -d nginx')
    await tap(m, 'compose-run')
    expect(m.text()).toContain('wslc is not available on this machine')
    expect(commands(fake)).toEqual([])
    // Something that never started does not count as a run; history still speaks emptiness
    expect(m.text()).toContain('No command has been run here yet')
  })
})

describe('Clearing and history', () => {
  it('RB-040 after clearing the first command stands again', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-add-port')
    await m.type('Host port', '8080')
    await m.type('Container port', '80')
    await tap(m, 'compose-run')
    held[0]!.ctl.chunk('stdout', `${CID}\n`)
    held[0]!.ctl.exit()
    await m.settle()
    await tap(m, 'compose-clear')
    expect(cmdLine(m)).toBe('wslc run -d')
    expect((m.field('compose-detach') as HTMLInputElement).checked).toBe(true)
    expect(rowsOf(m, 'Host port')).toBe(0)
    expect(m.text()).toContain('After a run, the wslc output shows up here.')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    expect(m.container.querySelector('.wsld__bar--ok')).toBeNull()
  })

  it('RB-041 clearing is not let through while an execution runs', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    expect(isDisabled(m, 'compose-clear')).toBe(true)
    expect(isDisabled(m, 'compose-import')).toBe(true)
    expect(value(m, 'compose-image')).toBe('nginx')
  })

  it('RB-042 the command that failed is in the history too', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'broken-image')
    await tap(m, 'compose-run')
    held[0]!.ctl.exit({ code: 1, stderr: '错误：拉不下来\n' })
    await m.settle()
    expect(m.text()).toContain('wslc run -d broken-image')
    expect(m.container.querySelectorAll('.wsld__run-hrow')).toHaveLength(1)
    // The row shows the execution time (MM-DD HH:mm:ss)
    expect(m.container.querySelector('.wsld__run-htime')?.textContent).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })

  it('RB-043 newest first, and the same command run back to back is recorded once', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'one')
    await tap(m, 'compose-run')
    held[0]!.ctl.exit()
    await m.settle()
    await m.type('Container name (--name)', 'two')
    await tap(m, 'compose-run')
    const second = cmdLine(m)
    held[1]!.ctl.exit()
    await m.settle()
    await tap(m, 'compose-run')
    held[2]!.ctl.exit()
    await m.settle()
    const list = m.container.querySelectorAll('.wsld__run-hrow')
    expect(list).toHaveLength(2)
    expect(list[0]?.querySelector('.wsld__run-hcmd')?.textContent).toBe(second)
  })

  it('RB-045 pressing restore takes the same road as reading back from the clipboard', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await m.type('Container name (--name)', 'web')
    await tap(m, 'compose-run')
    const executed = cmdLine(m)
    held[0]!.ctl.exit()
    await m.settle()
    await m.type('Container name (--name)', '别的名字')
    await tap(m, 'compose-restore-1')
    expect(cmdLine(m)).toBe(executed)
    expect(m.text()).toContain('Command read back from the run history; keep editing it in the form.')
    // Exactly the same as pasting the same command onto the clipboard and reading it back
    m.clipboard.text = executed
    await tap(m, 'compose-import')
    expect(cmdLine(m)).toBe(executed)
  })

  it('RB-046 restoring during an execution only gives a notice, the form stays', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'first')
    await tap(m, 'compose-run')
    held[0]!.ctl.exit()
    await m.settle()
    await m.type('Image', 'second')
    await tap(m, 'compose-run')
    await tap(m, 'compose-restore-1')
    expect(m.text()).toContain('Still executing; cancel or wait for it to finish before restoring from history.')
    expect(value(m, 'compose-image')).toBe('second')
  })

  it('RB-047 with no runs yet, history speaks emptiness', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    expect(m.text()).toContain('No command has been run here yet. Executed commands stay here, newest first, up to 100.')
  })

  it('RB-048 restarting the app wipes the history', async () => {
    const { fake, held } = stage()
    const m = await openRun(fake)
    await m.type('Image', 'nginx')
    await tap(m, 'compose-run')
    held[0]!.ctl.exit()
    await m.settle()
    expect(m.text()).toContain('wslc run -d nginx')
    m.unmount()

    const again = stage()
    const m2 = await openRun(again.fake)
    expect(m2.text()).toContain('No command has been run here yet')
  })

  it('RB-049 no entry point beyond run is findable on screen', async () => {
    const { fake } = stage()
    const m = await openRun(fake)
    const text = m.text().toLowerCase()
    // The page tab itself is labeled "Compose" — the contract is that no compose subcommand entry exists
    expect(text).not.toMatch(/compose (up|down|config|ps)/)
    expect(text).not.toContain('build')
  })
})

function countRuns(fake: TestAirship): number {
  return commands(fake).filter((line) => line.startsWith('wslc run ')).length
}
