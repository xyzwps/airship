// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { TestAirship, type BackendCtl } from '@airship/sdk/testing'
import { mountUi, type Mount } from '@airship/sdk/testing'
import VcpApp from '../VcpApp'
import { version as pkgVersion } from '../package.json'
import { answerFileCall } from './helpers/fakeFiles'
import { placeCard } from '../HelpTip'
import { ACODECS, HELP, VCODECS, type HelpKey } from '../help'
import type { AppApi, ShellEventListener } from '@airship/contract'

/**
 * The "what the UI reads out" entries of the VC booklet (src/apps/airship-ffmpeg/specs/airship-ffmpeg.md):
 * real mounts, real clicks, real output streams fed in.
 * ffmpeg is stood in by TestAirship's backend double: command lines land in backendCalls, streaming output
 * is pushed in per window by the case through ctl.event; the disk side (stat / head / copy / remove / list)
 * runs the real logic in `backendStore.ts`, with the fake volume inside the double standing in for the disk.
 *
 * TestAirship.api is assembled by spreading, and spreading only carries own properties; the three prototype
 * methods paths / theme / on must be added back before the app gets a complete API surface.
 */
function appApi(fake: TestAirship): AppApi {
  return Object.assign(fake.api, {
    paths: () => fake.paths(),
    theme: () => fake.theme(),
    on: (fn: ShellEventListener) => fake.on(fn)
  })
}

const FFMPEG = 'T:/ffmpeg.exe'
const SOURCE = 'T:/media/4k_demo.mkv'
const OUT = 'T:/media/4k_demo.mp4'

const PROBE_STDERR = `Input #0, matroska,webm, from 'T:/media/4k_demo.mkv':
  Duration: 00:01:40.00, start: 0.000000, bitrate: 5000 kb/s
  Stream #0:0: Video: hevc (Main), yuv420p(tv), 3840x2160, 25 fps, 25 tbr, 1k tbn
  Stream #0:1(chi): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s (default)
  Stream #0:2(eng): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s
  Stream #0:3(chi): Subtitle: subrip
  Stream #0:4: Video: mjpeg, 254x254 [SPC], 0 fps (attached pic)
  Stream #0:5(eng): Subtitle: hdmv_pgs_subtitle
`

interface Options {
  picks?: Array<string[] | string | null>
  ffmpeg?: string | null
  stderr?: string
  /** Different ffmpeg output per probed path: only switching the source inside one UI exercises the level fallback */
  stderrFor?: Record<string, string>
  files?: Record<string, string>
  /** System-preset theme for the relaunch leg of VC-092 (the stored mode still wins over it) */
  theme?: { mode: 'system' | 'dark' | 'light'; resolved: 'light' | 'dark' }
}

/** The streaming job in the case's hands: push a chunk of output into this window / report an exit (no result = clean exit) */
interface JobCtl {
  chunk(stream: 'stdout' | 'stderr', text: string): void
  exit(result?: { code?: number | null; signal?: string | null }): void
}

function rig(opts: Options = {}): { fake: TestAirship; api: AppApi; calls: string[][]; jobs: Map<string, JobCtl> } {
  const jobs = new Map<string, JobCtl>()
  const calls: string[][] = []
  const exe = 'ffmpeg' in opts ? (opts.ffmpeg ?? null) : FFMPEG
  const fake = new TestAirship({
    id: 'airship-ffmpeg',
    theme: opts.theme,
    picks: opts.picks ?? [[SOURCE]],
    files: { [SOURCE]: 'k'.repeat(2 * 1048576), ...(opts.files ?? {}) },
    backend: (method, payload, ctl: BackendCtl, test: TestAirship) => {
      // The five disk chores go through the real handle (the fake volume stands in for the disk); the process route is taken over by the reply table below
      const file = answerFileCall(method, payload, test)
      if (file) return file
      const args = ((payload ?? {}) as { args?: unknown }).args
      const list = Array.isArray(args) ? (args as string[]) : []
      if (method === 'locate') return exe
      if (method === 'start') {
        const jobId = String((payload as { jobId?: string }).jobId)
        jobs.set(jobId, {
          chunk: (stream, text) => ctl.event('job:chunk', { jobId, stream, text }),
          exit: (result = {}) => {
            jobs.delete(jobId)
            const done = { code: 0, signal: null, ...result }
            ctl.event('job:exit', { jobId, code: done.code, signal: done.signal })
          }
        })
        return { jobId }
      }
      if (method === 'kill') {
        const ctl2 = jobs.get(String((payload as { jobId?: string }).jobId))
        if (!ctl2) return false
        ctl2.exit({ code: null, signal: 'SIGKILL' })
        return true
      }
      if (method === 'killAll') return 0
      calls.push(list)
      // Everything besides probing (extracting subs, writing files) exits cleanly
      if (list.includes('-f') || list.includes('-y')) return { code: 0, signal: null, stdout: '', stderr: '' }
      const byPath = opts.stderrFor?.[list[list.length - 1] ?? '']
      return { code: 0, signal: null, stdout: '', stderr: byPath ?? opts.stderr ?? PROBE_STDERR }
    }
  })
  return { fake, api: appApi(fake), calls, jobs }
}

async function mount(api: AppApi, fake: TestAirship): Promise<Mount> {
  return mountUi(<VcpApp api={api} />, { fake })
}

async function openVideo(m: Mount): Promise<void> {
  await m.press('Open video')
  await m.settle(12)
}

/** The language switcher and the theme select live in the in-window settings view */
async function openSettings(m: Mount): Promise<void> {
  await m.press('Settings')
}

/** Theme picks resolve one promise deeper than a change event (setTheme publishes in a .then): the outer
 * act keeps that late subscriber update inside act, or React logs an unwrapped-update warning */
async function pickTheme(m: Mount, mode: string): Promise<void> {
  await act(async () => {
    await m.select('Theme', mode)
  })
}

/** The row of toggles on the processing chain: the order is the on-screen order (Scale is #0) */
async function pressToggle(m: Mount, index: number): Promise<void> {
  const el = m.container.querySelectorAll<HTMLButtonElement>('.vcp__toggle')[index]
  if (!el) throw new Error(`No toggle #${index + 1} in the processing chain`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await m.settle()
}

/** The two scale-level keys */
const levelKey = (m: Mount, p: 1080 | 2160): HTMLButtonElement =>
  m.container.querySelector<HTMLButtonElement>(`[data-test="scale-level-${p}"]`)!

async function pickLevel(m: Mount, p: 1080 | 2160): Promise<void> {
  const el = levelKey(m, p)
  if (!el) throw new Error(`No ${p}p level key on the UI`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await m.settle()
}

/** A checkbox/radio in the stream picker: click it by what its label reads */
async function pickStream(m: Mount, reads: string): Promise<void> {
  const label = [...m.container.querySelectorAll('label.vcp__pick')].find((l) => (l.textContent ?? '').includes(reads))
  const input = label?.querySelector('input')
  if (!input) throw new Error(`The stream area never reads "${reads}"`)
  await act(async () => {
    ;(input as HTMLInputElement).click()
  })
  await m.settle()
}

async function setPath(m: Mount, value: string): Promise<void> {
  const el = m.container.querySelector<HTMLInputElement>('.vcp__path')
  if (!el) throw new Error('No output path field on the UI')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await m.settle()
}

/** Pointer events: React's onMouseEnter/onMouseLeave are synthesized from mouseover/mouseout */
async function fireMouse(m: Mount, el: Element, type: 'mouseover' | 'mouseout'): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body }))
  })
  await m.settle()
}

function helpBtn(m: Mount, k: string): Element {
  const el = m.container.querySelector(`.vcp__help[data-help="${k}"]`)
  if (!el) throw new Error(`No ? button next to "${k}" on the UI`)
  return el
}

async function hoverHelp(m: Mount, k: string): Promise<void> {
  await fireMouse(m, helpBtn(m, k), 'mouseover')
}

async function unhoverHelp(m: Mount, k: string): Promise<void> {
  await fireMouse(m, helpBtn(m, k), 'mouseout')
}

const helpCard = (m: Mount, k: string): HTMLElement | null =>
  m.container.querySelector(`.vcp__help-card[data-help="${k}"]`)

/** The card does not collapse instantly: a grace beat sits between the ? and the card; asserting "collapsed" must wait it out */
async function pastGrace(m: Mount): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 240))
  })
  await m.settle()
}

const command = (m: Mount): string => (m.container.querySelector('.vcp__cmd') as HTMLElement).textContent ?? ''

/** Find a select by "which option this field contains" and pick one: pass either the visible text or the option value */
async function chooseBy(m: Mount, oneOf: string, value: string): Promise<void> {
  const select = [...m.container.querySelectorAll('select')].find((el) =>
    [...el.querySelectorAll('option')].some((o) => o.value === oneOf || o.textContent === oneOf)
  ) as HTMLSelectElement | undefined
  if (!select) throw new Error(`No select containing "${oneOf}" on the UI`)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    setter?.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await m.settle()
}

describe('Opening a file: the UI reads out what ffmpeg says', () => {
  it('VC-001 Probing asks ffmpeg one question: -hide_banner -i <file>', async () => {
    const { fake, api, calls } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect(calls[0]).toEqual(['-hide_banner', '-i', SOURCE])
    // At startup it first asks the backend "where is ffmpeg" (the top-bar ready/unavailable chip depends on it); the probe itself goes through the same invoke
    expect(fake.backendCalls[0]!.method).toBe('locate')
    expect(
      fake.backendCalls.filter((c) => c.method === 'run').map((c) => (c.payload as { args: string[] }).args)[0]
    ).toEqual(['-hide_banner', '-i', SOURCE])
    m.unmount()
  })

  it('VC-002 The top bar reads out duration, format, bitrate, size and stream count', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect(m.text()).toContain('4k_demo.mkv')
    expect(m.text()).toContain('00:01:40.00')
    expect(m.text()).toContain('5000 kb/s')
    expect(m.text()).toContain('2.0 MB')
    expect(m.text()).toContain('6 streams')
    expect(m.has('No video opened yet')).toBe(false)
    m.unmount()
  })

  it('VC-008 The stream list recognizes cover streams and bitmap subtitles', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect(m.text()).toContain('(cover)')
    expect(m.text()).toContain('(bitmap)')
    expect(m.text()).toContain('v:0 hevc 3840x2160 25fps')
    m.unmount()
  })

  it('VC-051 After opening a video the output path lands automatically in the source directory', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect((m.container.querySelector('.vcp__path') as HTMLInputElement).value).toBe(OUT)
    m.unmount()
  })

  it('VC-074 The output name follows the configuration: the scale segment grows and retracts on its own, the extension always follows the container', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    const field = (): string => (m.container.querySelector('.vcp__path') as HTMLInputElement).value

    // Turn scaling on (landing on 1080p) → that segment grows into the name on its own
    await pressToggle(m, 0)
    expect(field()).toBe('T:/media/4k_demo_1080p.mp4')

    // Switch to 2160p → the segment follows; turn scaling off → the segment retracts
    await pickLevel(m, 2160)
    expect(field()).toBe('T:/media/4k_demo_2160p.mp4')
    await pressToggle(m, 0)
    expect(field()).toBe(OUT)

    // Switch container → the extension follows
    await chooseBy(m, 'mp4', 'mkv')
    expect(field()).toBe('T:/media/4k_demo.mkv')

    // After a hand-typed name the stem is never overwritten again, but a container swap still swaps the extension
    await setPath(m, 'T:/media/我起的名字.mkv')
    await pressToggle(m, 0)
    expect(field()).toBe('T:/media/我起的名字.mkv')
    await chooseBy(m, 'mkv', 'mp4')
    expect(field()).toBe('T:/media/我起的名字.mp4')
    m.unmount()
  })

  it('VC-075 Hand-typed extension clashes with the container: the checks area reads it out, and "Change to .mp4" works', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await setPath(m, 'T:/media/4k_demo.avi')

    expect(m.text()).toContain('Output name ends in .avi but the container is mp4: ffmpeg picks the container by extension, so the product will be .avi.')
    await m.press('Change to .mp4')
    expect((m.container.querySelector('.vcp__path') as HTMLInputElement).value).toBe('T:/media/4k_demo.mp4')
    expect(m.text()).not.toContain('ends in .avi')
    m.unmount()
  })

  it('VC-052 What the UI says when no video has been opened', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    expect(m.text()).toContain('No video opened yet')
    expect(m.text()).toContain('After opening a video, pick video / audio / subtitle tracks here.')
    expect(m.text()).toContain('No video has been opened yet.')
    expect(m.byText('Batch apply').disabled).toBe(true)
    expect(m.byText('Submit job').disabled).toBe(true)
    expect(m.text()).toContain('The queue is empty.')
    expect(m.text()).toContain('Queue empty')
    m.unmount()
  })

  it('VC-069 With ffmpeg unavailable: the top-bar chip and the reason from forcing an open', async () => {
    const { fake, api } = rig({ ffmpeg: null })
    const m = await mount(api, fake)
    expect(m.text()).toContain('ffmpeg unavailable')

    await openVideo(m)
    expect(m.text()).toContain('ffmpeg not found')
    expect(m.text()).not.toContain('Error invoking remote method')
    m.unmount()
  })
})

describe('Command, checks and fixes all on one screen', () => {
  it('VC-063 The command row is exactly the arguments about to run, following every UI change', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect(command(m)).toContain(`ffmpeg -y -i ${SOURCE}`)
    expect(command(m)).toContain('-map 0:v:0')
    expect(command(m)).toContain(OUT)

    await pressToggle(m, 0)
    expect(command(m)).toContain('-vf scale=-2:1080')
    m.unmount()
  })

  it('VC-064 An error in the checks greys out Submit; restoring a keepable stream makes it clickable', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    await pickStream(m, 'No video')
    await pickStream(m, 'a:0')
    expect(m.text()).toContain('No stream is kept; the output would be an empty file.')
    expect(m.byText('Submit job').disabled).toBe(true)

    await pickStream(m, 'a:0')
    expect(m.byText('Submit job').disabled).toBe(false)
    m.unmount()
  })

  it('VC-062 The one-click fix is clickable in the UI: choosing copy for the picture changes the command after the fix', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await pressToggle(m, 0)
    await chooseBy(m, 'libsvtav1', 'copy')

    expect(command(m)).toContain('-c:v copy')
    expect(m.text()).toContain('video codec cannot be "copy"')
    await m.press('Use x264')
    expect(command(m)).toContain('-c:v libx264')
    expect(m.text()).not.toContain('video codec cannot be "copy"')
    m.unmount()
  })

  it('VC-068 Copy command: the clipboard holds that row, and the button switches to "Copied"', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    const cmd = command(m)

    await m.press('Copy command')
    expect(m.clipboard.text).toBe(cmd)
    expect(m.text()).toContain('Copied')
    m.unmount()
  })
})

describe('Submitting jobs and the right-hand queue', () => {
  it('VC-065 After submitting, #1 appears on the right, and the command line reaching the backend carries the progress pipe', async () => {
    const { fake, api, jobs } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')

    const call = fake.backendCalls.find((c) => c.method === 'start')
    const args = (call?.payload as { args: string[] })?.args ?? []
    expect(args.slice(0, 4)).toEqual(['-hide_banner', '-nostats', '-progress', 'pipe:1'])
    expect(args).toContain('-i')
    expect(args[args.length - 1]).toBe(OUT)
    expect(m.text()).toContain('#1')
    expect(m.text()).toContain('4k_demo.mkv')
    expect(jobs.size).toBe(1)
    m.unmount()
  })

  it('VC-066 Running: the status and speed read out the chunk the backend pushed', async () => {
    const { fake, api, jobs } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    const ctl = [...jobs.values()][0]!

    await act(async () => {
      ctl.chunk('stdout', 'out_time=00:00:50.000000\nspeed=2.35x\n')
    })
    await m.settle()
    expect(m.text()).toContain('Running 50%')
    expect(m.text()).toContain('2.35x')
    expect(m.text()).toContain('elapsed')
    expect(m.has('Stop')).toBe(true)
    m.unmount()
  })

  it('VC-067 Finished: the status reads "Done" plus the size actually written out', async () => {
    const { fake, api, jobs } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    const ctl = [...jobs.values()][0]!
    fake.seed(OUT, 'y'.repeat(2 * 1048576 + 100))

    await act(async () => {
      ctl.chunk('stdout', 'progress=end\n')
      ctl.exit({ code: 0 })
    })
    await m.settle(12)
    expect(m.text()).toContain('Done 2.0 MB')
    expect(m.text()).toContain('Done 1')
    expect(m.byText('Remove')).toBeTruthy()
    m.unmount()
  })

  it('VC-070 Crashed: the status reads "Failed", the second row reads the last error line', async () => {
    const { fake, api, jobs } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    const ctl = [...jobs.values()][0]!

    await act(async () => {
      ctl.chunk('stderr', 'frame= 0\n[libx264] error: 写不进去\n')
      ctl.exit({ code: 1 })
    })
    await m.settle(12)
    expect(m.text()).toContain('Failed')
    expect(m.text()).toContain('error: 写不进去')
    expect(m.text()).toContain('Failed 1')
    m.unmount()
  })

  it('VC-071 Stop all: the running one reads "Stopped", the queued one "Cancelled"', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    await setPath(m, 'T:/media/第二条.mp4')
    await m.press('Submit job')

    expect(m.text()).toContain('Running 1 · Queued 1')
    await m.press('Stop all')
    expect(m.text()).toContain('Stopped')
    expect(m.text()).toContain('Cancelled')
    m.unmount()
  })

  it('VC-073 With two queued jobs the summary reads each count, and the running one is not swept away by "Clear finished"', async () => {
    const { fake, api, jobs } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    await setPath(m, 'T:/media/第二条.mp4')
    await m.press('Submit job')
    expect(m.text()).toContain('Running 1 · Queued 1')

    await m.press('Clear finished')
    expect(m.text()).toContain('Running 1 · Queued 1')

    const ctl = [...jobs.values()][0]!
    fake.seed(OUT, 'y'.repeat(1048576))
    await act(async () => {
      ctl.exit({ code: 0 })
    })
    await m.settle(12)
    // A serial queue: finishing one automatically picks up the queued one, hence "running + done" two counts
    expect(m.text()).toContain('Running 1 · Done 1')
    m.unmount()
  })

  it('VC-072 Batch apply: two files each become one job; a clashing name renames itself and writes it into the note', async () => {
    // Two dialogs: opening the video picks one, batch apply picks two (the clashing output must rename itself)
    const { fake, api } = rig({ picks: [[SOURCE], [SOURCE, 'T:/media/4k_demo.mp4']] })
    fake.vol.set('T:/media/4k_demo.mp4', 'k'.repeat(1 << 20))
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Batch apply')

    expect(m.text()).toContain('#1')
    expect(m.text()).toContain('#2')
    expect(m.text()).toContain('4k_demo_2.mp4')
    expect(m.text()).toContain('renamed to 4k_demo_2.mp4')
    m.unmount()
  })
})

describe('The ? beside each parameter: hover reads out what it does and what it costs', () => {
  it('VC-076 Hovering ? shows the help card: both sentences are readable', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    expect(helpCard(m, 'scale')).toBeNull()
    await hoverHelp(m, 'scale')
    const card = helpCard(m, 'scale')
    expect(card?.textContent).toContain('Scale')
    expect(card?.textContent).toContain('pick one of two levels: 1080p or 2160p')
    expect(card?.textContent).toContain('Stepping down requires re-encoding')
    m.unmount()
  })

  it('VC-077 A pure icon button: the accessible name carries the parameter name, keyboard focus also shows the card, blur closes it', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    const btn = m.container.querySelector('.vcp__help[data-help="crf"]') as HTMLElement

    expect(btn.getAttribute('aria-label')).toBe('Help: Quality / speed')
    await act(async () => {
      btn.focus()
    })
    await m.settle()
    expect(helpCard(m, 'crf')).toBeTruthy()

    await act(async () => {
      btn.blur()
    })
    await pastGrace(m)
    expect(helpCard(m, 'crf')).toBeNull()
    m.unmount()
  })

  it('VC-080 The ? and the card are one hit area: moving the pointer onto the card keeps it; leaving both closes it', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    await hoverHelp(m, 'scale')
    const card = helpCard(m, 'scale') as HTMLElement
    expect(card).toBeTruthy()

    // The pointer leaves the ? and lands on the card within the grace beat: the card stays, the same one
    await fireMouse(m, helpBtn(m, 'scale'), 'mouseout')
    await fireMouse(m, card, 'mouseover')
    await pastGrace(m)
    expect(helpCard(m, 'scale')).toBe(card)

    // Leaving both sides with no catch inside the grace beat: only then does it close
    await fireMouse(m, card, 'mouseout')
    await pastGrace(m)
    expect(helpCard(m, 'scale')).toBeNull()
    m.unmount()
  })

  it('VC-078 The three spots words cannot explain each carry a tiny animation; the Scale card is just two sentences of text', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    for (const k of ['crf', 'faststart', 'pixfmt']) {
      await hoverHelp(m, k)
      expect(helpCard(m, k)?.querySelector('.vcp__demo')).toBeTruthy()
      await unhoverHelp(m, k)
    }

    await hoverHelp(m, 'scale')
    expect(helpCard(m, 'scale')?.querySelector('.vcp__demo')).toBeNull()
    m.unmount()
  })

  it('VC-079 A ? next to every parameter: the on-screen ? buttons and the copy table match one for one, both sentences speak', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    const keys = Object.keys(HELP) as HelpKey[]
    const onScreen = [...m.container.querySelectorAll<HTMLElement>('.vcp__help')].map((b) => b.dataset.help)
    expect(onScreen.slice().sort()).toEqual(keys.slice().sort())

    let withDemo = 0
    for (const k of keys) {
      await hoverHelp(m, k)
      const card = helpCard(m, k)
      expect(card, `Hovering the ? next to "${k}" showed no card`).toBeTruthy()
      expect(card?.textContent).toContain('What it does')
      expect(card?.textContent).toContain('What it costs')
      // Both sentences must actually say something; no empty slots
      expect(HELP[k].what.length).toBeGreaterThan(12)
      expect(HELP[k].cost.length).toBeGreaterThan(12)
      if (card?.querySelector('.vcp__demo')) withDemo += 1
      await unhoverHelp(m, k)
    }
    expect(withDemo).toBe(3)
    m.unmount()
  })
})

describe('Where the help card sits and what its caret points at', () => {
  const VIEW = { w: 1100, h: 740 }
  const SIZE = { w: 320, h: 200 }
  const at = (top: number, left = 300): { left: number; top: number; bottom: number; width: number } => ({
    left,
    top,
    bottom: top + 16,
    width: 16
  })

  it('VC-081 No room below flips it above, and the caret moves from the card top edge to the bottom', () => {
    const room = placeCard(at(100), SIZE, VIEW)
    expect(room.side).toBe('below')
    expect(room.top).toBe(124) // bottom edge of the ? at 116 + 8
    expect(room.caretX).toBe(160) // the card is centered exactly on the ?: the caret sits dead center

    const tight = placeCard(at(600), SIZE, VIEW)
    expect(tight.side).toBe('above')
    expect(tight.top).toBe(392) // 600 - 8 - 200
  })

  it('VC-081 When the viewport edge squeezes the card sideways, the caret still finds the ? column', () => {
    const atEdge = placeCard(at(100, 8), SIZE, VIEW)
    expect(atEdge.left).toBe(8) // would have centered on the ? (-144), squeezed to the edge
    expect(atEdge.caretX).toBe(14) // the caret pins to the minimum offset, still facing the ?
  })
})

/** Probe output with a single 854×480 video stream, used to verify "source smaller than the level" */
const STD_480 = `Input #0, matroska,webm, from 'T:/media/4k_demo.mkv':
  Duration: 00:01:40.00, start: 0.000000, bitrate: 5000 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(tv), 854x480, 25 fps, 25 tbr, 1k tbn
  Stream #0:1(chi): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s (default)
`

/** Source height exactly 1080: the 2160p level would upscale */
const STD_1080 = STD_480.replace('854x480', '1920x1080')

describe('Processing chain: an off row shows no trailing controls; scale has only two levels', () => {
  /** The processing-chain card: input fields are counted only inside this card */
  function chain(m: Mount): HTMLElement {
    const card = [...m.container.querySelectorAll('section.card')].find((c) =>
      (c.querySelector('.card__title')?.textContent ?? '').includes('Processing chain')
    )
    if (!card) throw new Error('No processing-chain card on the UI')
    return card as HTMLElement
  }

  const nums = (m: Mount): number => chain(m).querySelectorAll('.vcp__num').length

  it('VC-082 With a toggle off its row keeps only the switch; the trailing controls appear only once it is on', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    // All eight rows off: not one input field inside the chain, and even the caption text never appears
    // (count only this card: codec option notes also carry glyphs like "×", comparing the whole page would misfire)
    expect(nums(m)).toBe(0)
    expect(chain(m).querySelectorAll('.vcp__time').length).toBe(0)
    expect(chain(m).textContent ?? '').not.toContain('Fast seek')
    expect(chain(m).textContent ?? '').not.toContain('×')

    // The second toggle is Pad (Scale holds #0): the two numbers appear only after opening it
    await pressToggle(m, 1)
    expect(nums(m)).toBe(2)
    await pressToggle(m, 1)
    expect(nums(m)).toBe(0)
    m.unmount()
  })

  it('VC-083 Scale has a toggle: the two level keys appear only once on; pick a level and the chosen one lights up', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    // Off means neither level key appears — the same rule as the other seven rows
    expect(levelKey(m, 1080)).toBeFalsy()
    expect(command(m)).not.toContain('scale=')

    await pressToggle(m, 0)
    expect(levelKey(m, 1080).className).toContain('vcp__level--on')
    expect(command(m)).toContain('-vf scale=-2:1080')

    await pickLevel(m, 2160)
    expect(levelKey(m, 2160).className).toContain('vcp__level--on')
    expect(levelKey(m, 1080).className).not.toContain('vcp__level--on')
    expect(command(m)).toContain('-vf scale=-2:2160')

    await pressToggle(m, 0)
    expect(command(m)).not.toContain('scale=')
    expect(levelKey(m, 1080)).toBeFalsy()
    m.unmount()
  })

  it('VC-084 Both levels above the source: the toggle greys itself out and reads the reason; one level above: only that level greys', async () => {
    // A 480 source: nothing in the row is usable — the toggle greys out, and the level keys never appear
    const a = rig({ stderr: STD_480 })
    const m = await mount(a.api, a.fake)
    await openVideo(m)
    const sw = m.container.querySelectorAll<HTMLButtonElement>('.vcp__toggle')[0] as HTMLButtonElement
    expect(sw.disabled).toBe(true)
    expect(sw.getAttribute('aria-label')).toBe('Source height 480: both 1080p and 2160p would upscale, not selectable')
    expect(levelKey(m, 1080)).toBeFalsy()
    m.unmount()

    // A 1080 source: the toggle works, and once on only 1080p is selectable; 2160p greys out with the reason spelled out
    const b = rig({ stderr: STD_1080 })
    const m2 = await mount(b.api, b.fake)
    await openVideo(m2)
    expect((m2.container.querySelectorAll('.vcp__toggle')[0] as HTMLButtonElement).disabled).toBe(false)
    await pressToggle(m2, 0)
    expect(levelKey(m2, 1080).disabled).toBe(false)
    expect(levelKey(m2, 2160).disabled).toBe(true)
    expect(levelKey(m2, 2160).getAttribute('aria-label')).toBe('2160p exceeds source height 1080; that is upscaling, not selectable')
    m2.unmount()

    // Switch to a 1080 source while 2160p is chosen: the level falls to 1080p on its own and the name follows
    const SMALL = 'T:/media/小片.mp4'
    const c = rig({ picks: [[SOURCE], [SMALL]], stderrFor: { [SMALL]: STD_1080 }, files: { [SMALL]: 'k'.repeat(1048576) } })
    const m3 = await mount(c.api, c.fake)
    await openVideo(m3)
    await pressToggle(m3, 0)
    await pickLevel(m3, 2160)
    expect((m3.container.querySelector('.vcp__path') as HTMLInputElement).value).toBe('T:/media/4k_demo_2160p.mp4')
    await openVideo(m3)
    expect(levelKey(m3, 2160).disabled).toBe(true)
    expect((m3.container.querySelector('.vcp__path') as HTMLInputElement).value).toBe('T:/media/小片_1080p.mp4')
    m3.unmount()
  })
})

describe('Codec options each carry their own "how to choose"', () => {
  const selectWith = (m: Mount, oneValue: string): HTMLSelectElement =>
    [...m.container.querySelectorAll('select')].find((el) =>
      [...el.querySelectorAll('option')].some((o) => o.value === oneValue)
    ) as HTMLSelectElement

  /** Read one option table against the UI: every option is "codec name · trade-off", none missing, nothing changed */
  function checkNotes(m: Mount, oneValue: string, list: Array<{ v: string; note: string }>): void {
    expect([...selectWith(m, oneValue).options].map((o) => o.textContent ?? '')).toEqual(
      list.map((c) => `${c.v} · ${c.note}`)
    )
  }

  it('VC-085 Every video and audio codec option is followed by its trade-off, and the chosen one reads it inside the box too', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)

    checkNotes(m, 'hevc_nvenc', VCODECS)
    checkNotes(m, 'libopus', ACODECS)

    // The selected option also carries that segment inside the box
    await chooseBy(m, 'copy', 'copy')
    const v = selectWith(m, 'hevc_nvenc')
    expect(v.value).toBe('copy')
    expect(v.selectedOptions[0]?.textContent).toContain('without re-encoding')

    await chooseBy(m, 'libopus', 'libopus')
    const a = selectWith(m, 'libopus')
    expect(a.value).toBe('libopus')
    expect(a.selectedOptions[0]?.textContent).toContain('older devices and mp4')
    m.unmount()
  })
})

describe('Language switcher: the UI speaks English or Simplified Chinese', () => {
  it('VC-086 Choosing「简体中文」turns the main screen Chinese', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openSettings(m)
    await m.select('Language', 'zh')

    expect(m.has('打开视频')).toBe(true)
    expect(m.has('尚未打开视频')).toBe(true)
    expect(m.has('要保留的轨道')).toBe(true)
    expect(m.has('队列里没有任何任务。')).toBe(true)
    // The checks sentence composed by command.ts is translated where it is displayed
    expect(m.has('还没有打开任何视频。')).toBe(true)
    expect(m.has('No video opened yet')).toBe(false)
    expect(document.documentElement.lang).toBe('zh-CN')
    m.unmount()
  })

  it('VC-087 Module-composed sentences already on screen repaint on the switch, with no further clicks', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await m.press('Submit job')
    expect(m.text()).toContain('Running 0%')
    expect(m.text()).toContain('Running 1')

    await openSettings(m)
    await m.select('Language', 'zh')
    expect(m.has('进行中 0%')).toBe(true)
    expect(m.has('进行 1')).toBe(true)
    expect(m.has('Running')).toBe(false)
    m.unmount()
  })

  it('VC-088 The help cards speak Chinese too, codec suffix notes included', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openVideo(m)
    await openSettings(m)
    await m.select('Language', 'zh')

    await hoverHelp(m, 'scale')
    const card = helpCard(m, 'scale')
    expect(card?.textContent).toContain('缩放')
    expect(card?.textContent).toContain('它做什么')
    expect(card?.textContent).toContain('1080p 或 2160p')

    const option = [...m.container.querySelectorAll('option')].find(
      (o) => (o.textContent ?? '').startsWith('libx264 ·')
    )
    expect(option?.textContent).toBe('libx264 · CPU 编码，兼容性最好')
    m.unmount()
  })

  it('VC-089 The language choice persists: a fresh launch starts in the chosen language', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openSettings(m)
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    // A fresh launch reading the same settings store paints Chinese from the first settled frame
    const again = rig()
    again.fake.settingsStore['lang'] = 'zh'
    const m2 = await mount(again.api, again.fake)
    expect(m2.has('打开视频')).toBe(true)
    expect(document.documentElement.lang).toBe('zh-CN')
    m2.unmount()
  })
})

describe('Settings view: language, theme and the app version', () => {
  it('VC-090「Settings」opens the view: language, theme and version lines, in both languages', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openSettings(m)

    expect(m.has('Language')).toBe(true)
    expect(m.has('Theme')).toBe(true)
    const themeSelect = m.field('Theme') as HTMLSelectElement
    expect([...themeSelect.options].map((o) => o.textContent)).toEqual(['Follow system', 'Dark', 'Light'])
    expect(m.text()).toContain(`Version ${pkgVersion}`)

    await m.select('Language', 'zh')
    expect(m.has('设置')).toBe(true)
    expect(m.has('主题')).toBe(true)
    expect(m.has('返回')).toBe(true)
    expect(m.text()).toContain(`版本 ${pkgVersion}`)
    // The three theme names are the host's own words: they stay English in a Chinese UI
    expect([...(m.field('主题') as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'Follow system',
      'Dark',
      'Light'
    ])

    // One button returns to the main screen
    await m.press('返回')
    expect(m.field('主题')).toBeNull()
    m.unmount()
  })

  it('VC-091 The version line reads this app package.json version verbatim', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openSettings(m)
    expect(pkgVersion).toBeTruthy()
    expect(m.text()).toContain(`Version ${pkgVersion}`)
    m.unmount()
  })

  it('VC-092 Choosing「Dark」leaves the document dark and survives relaunch', async () => {
    const { fake, api } = rig()
    const m = await mount(api, fake)
    await openSettings(m)
    await pickTheme(m, 'light')
    expect(document.documentElement.dataset.theme).toBe('light')
    await pickTheme(m, 'dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(fake.settingsStore['theme']).toEqual({ mode: 'dark' })
    m.unmount()

    // Relaunch on the same settings store: the stored dark wins over a light system preset,
    // and the settings view never had to be opened for it to land
    const again = rig({ theme: { mode: 'system', resolved: 'light' } })
    again.fake.settingsStore['theme'] = { mode: 'dark' }
    const m2 = await mount(again.api, again.fake)
    expect(document.documentElement.dataset.theme).toBe('dark')
    m2.unmount()
  })
})
