// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  askConfirm,
  commands,
  imagesNdjson,
  imagesUntagged,
  listEmpty,
  makeFake,
  mountWsld,
  ndjson,
  pullNew,
  pullUpToDate,
  rows,
  tap,
  twoTags,
  unmountAll,
  type JobCall,
  type JobCtl,
} from './support'
import type { TestAirship } from '@airship/sdk/testing'
import type { Mount } from '@airship/sdk/testing'
import type { WslcResult } from '../cli'

/**
 * IM-001 ~ IM-049: the image list, plus pull / delete / force-delete.
 *
 * Delete and pull run as streaming jobs, so the "in progress" stretch is held by the test;
 * command lines always come from what `commands(fake)` really emitted.
 */

const BUSY = 'docker.1ms.run/library/busybox:latest'
const FREE = 'docker.1ms.run/library/hello-world:latest'
const UNTAGGED_ID = 'deadbeef1234'

/** The refusal-over-conflict real stderr (shape from the wslc 3.0.1 measurements) */
const CONFLICT = [
  `conflict: unable to remove repository reference "${BUSY}" (must force) - container f47fdddf9219 is using its referenced image aaef90e06523`,
  '错误代码： ERROR_SHARING_VIOLATION',
  '如果此错误是意外错误，请考虑搜索现有问题或在 https://github.com/microsoft/WSL/issues 提交新问题。'
].join('\n')

const NOT_FOUND = [
  `未找到镜像 '${FREE}'。`,
  '错误代码： WSLC_E_IMAGE_NOT_FOUND',
  '如果此错误是意外错误，请考虑搜索现有问题或在 https://github.com/microsoft/WSL/issues 提交新问题。'
].join('\n')

interface Held {
  call: JobCall
  ctl: JobCtl
}

function stage(setup: { images?: () => Partial<WslcResult>; list?: string } = {}) {
  const held: Held[] = []
  const fake = makeFake({
    run: (args) => {
      if (args[0] === 'images') return setup.images?.() ?? { stdout: imagesNdjson() }
      return { stdout: setup.list ?? listEmpty() }
    },
    start: (call, ctl) => {
      held.push({ call, ctl })
    }
  })
  return { fake, held }
}

/** Open the app parked on the "Images" page */
async function openImages(fake: TestAirship): Promise<Mount> {
  const m = await mountWsld(fake)
  await m.settle()
  await m.press('Images')
  await m.settle()
  return m
}

const imageLines = (m: Mount): string[] =>
  Array.from(m.container.querySelectorAll('.wsld__image')).map((el) => el.textContent ?? '')

const lineOf = (m: Mount, name: string): string =>
  imageLines(m).find((text) => text.includes(name)) ?? ''

/** Image rows that spin a busy indicator right now */
const spinningRows = (m: Mount): string[] =>
  Array.from(m.container.querySelectorAll('.wsld__image'))
    .filter((row) => row.querySelector('[role="status"]') !== null)
    .map((row) => row.textContent ?? '')

const removeBtn = (m: Mount, reference: string): HTMLButtonElement => {
  const el = m.field(`images-remove-${reference}`)
  if (!el) throw new Error(`No delete button on the "${reference}" row`)
  return el as HTMLButtonElement
}

const pullBox = (m: Mount): HTMLElement => {
  const el = m.field('images-pull-box')
  if (!el) throw new Error('Pull box not found on screen')
  return el
}

/** Pulling is not a common action: one footer button opens the dialog that holds box, timer and output */
async function openPull(m: Mount): Promise<void> {
  await tap(m, 'images-pull-open')
  await m.settle()
}

/** Open that dialog and put the reference in its box */
async function typeRef(m: Mount, reference: string): Promise<void> {
  await openPull(m)
  await m.type('Image reference, e.g. docker.1ms.run/library/redis:7', reference)
}

const errorBar = (m: Mount): string => m.container.querySelector('.wsld__bar--error')?.textContent ?? ''
const okBar = (m: Mount): string => m.container.querySelector('.wsld__bar--ok')?.textContent ?? ''
const imagesCalls = (fake: TestAirship): string[] =>
  commands(fake).filter((line) => line.includes('images --format json'))

// Every case starts from a clean UI: a failing case never leaves duplicate-ID wreckage for the next one
afterEach(() => {
  vi.useRealTimers()
  unmountAll()
})

describe('What shows is what this machine has', () => {
  it('IM-001 landing on the Images page loads once automatically and emits only that one command', async () => {
    const { fake } = stage()
    const m = await openImages(fake)

    expect(commands(fake)).toEqual(['wslc list -a --format json', 'wslc images --format json'])
    expect(imageLines(m)).toHaveLength(2)
    expect(m.text()).toContain(BUSY)
    expect(m.text()).toContain(FREE)
    m.unmount()
  })

  it('IM-002 a row reports only these few things', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    const line = lineOf(m, BUSY)

    expect(line).toContain(BUSY)
    expect(line).toContain('4.45MB')
    expect(line).toContain('Used by 2 containers')
    expect(line).toMatch(/ID aaef90e06523 · created \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
    expect(line).not.toContain('GMT+8')
    m.unmount()
  })

  it('IM-003 the reference count parses whether string or number', async () => {
    const [busy] = rows(imagesNdjson())
    const { fake } = stage({
      images: () => ({
        stdout: ndjson([{ ...busy!, Containers: '2' }, { ...busy!, ID: 'cc1122334455', Tag: 'other', Containers: 2 }])
      })
    })
    const m = await openImages(fake)

    expect(imageLines(m).filter((text) => text.includes('Used by 2 containers'))).toHaveLength(2)
    m.unmount()
  })

  it('IM-004 an unparseable reference count reads as nobody using it', async () => {
    const [busy] = rows(imagesNdjson())
    const asText = { ...busy!, Repository: 'docker.1ms.run/library/redis', Containers: 'N/A' }
    const asEmpty = { ...busy!, Repository: 'docker.1ms.run/library/redis', Tag: '7', Containers: '' }
    const noField = { ...busy!, Repository: 'docker.1ms.run/library/redis' }
    delete (noField as Record<string, unknown>)['Containers']

    const cases: Array<[string, Record<string, unknown>]> = [
      ['N/A', asText],
      ['empty string', asEmpty],
      ['field absent', noField]
    ]
    for (const [label, row] of cases) {
      const one = stage({ images: () => ({ stdout: ndjson([row]) }) })
      const m = await openImages(one.fake)
      expect(lineOf(m, 'docker.1ms.run/library/redis'), `when the count reads ${label}`).toContain('Not used by any container')
      expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
      m.unmount()
    }
  })

  it('IM-005 an untagged image has its own way of being named', async () => {
    const { fake } = stage({ images: () => ({ stdout: imagesUntagged() }) })
    const m = await openImages(fake)

    expect(m.text()).toContain('Untagged · deadbeef1234')
    expect(m.text()).not.toContain('<none>')

    const onlyRepo = ndjson([{ ...rows(imagesNdjson())[0]!, Tag: '<none>' }])
    const second = stage({ images: () => ({ stdout: onlyRepo }) })
    const m2 = await openImages(second.fake)
    expect(lineOf(m2, 'docker.1ms.run/library/busybox')).toContain('docker.1ms.run/library/busybox')
    expect(m2.text()).not.toContain('<none>')
    m2.unmount()
    m.unmount()
  })

  it('IM-006 two tags of one image take two rows, never merged by ID', async () => {
    const { fake } = stage({ images: () => ({ stdout: twoTags() }) })
    const m = await openImages(fake)

    expect(imageLines(m)).toHaveLength(3)
    expect(m.text()).toContain(`${BUSY}`)
    expect(m.text()).toContain('docker.1ms.run/library/busybox:backup')
    const both = imageLines(m).filter((text) => text.includes('aaef90e06523'))
    expect(both).toHaveLength(2)
    m.unmount()
  })

  it('IM-037 referenced images sort first, then by repository and tag within a tier', async () => {
    const { fake } = stage({ images: () => ({ stdout: twoTags() }) })
    const m = await openImages(fake)
    const names = Array.from(m.container.querySelectorAll('.wsld__image-name')).map(
      (el) => el.textContent ?? ''
    )

    // busybox is used by 2 containers, so both its tags lead hello-world; within the tier backup precedes latest
    expect(names).toEqual([
      'docker.1ms.run/library/busybox:backup',
      BUSY,
      'docker.1ms.run/library/hello-world:latest'
    ])
    m.unmount()
  })

  it('IM-030 IM-031 empty output is not an error, and re-laid-out rows are still there', async () => {
    const none = stage({ images: () => ({ stdout: '' }) })
    const m = await openImages(none.fake)
    expect(m.text()).toContain('No images on this machine yet')
    expect(errorBar(m)).toBe('')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()

    const pretty = JSON.stringify(rows(imagesNdjson()), null, 2)
    const indented = stage({ images: () => ({ stdout: pretty }) })
    const m2 = await openImages(indented.fake)
    expect(imageLines(m2)).toHaveLength(2)
    expect(lineOf(m2, BUSY)).toContain('4.45MB')
    m2.unmount()

    const array = stage({ images: () => ({ stdout: JSON.stringify(rows(imagesNdjson())) }) })
    const m3 = await openImages(array.fake)
    expect(imageLines(m3)).toHaveLength(2)
    m3.unmount()
  })

  it('IM-032 an unreadable line says which line it was, about images', async () => {
    const { fake } = stage({ images: () => ({ stdout: `${imagesNdjson().trim()}\n这一行不是 JSON` }) })
    const m = await openImages(fake)

    expect(errorBar(m)).toContain('line 3')
    expect(errorBar(m)).toContain('image')
    expect(errorBar(m)).toContain('这一行不是 JSON')
    m.unmount()
  })

  it('IM-033 a failed read does not wipe the list already seen', async () => {
    let reply: Partial<WslcResult> = { stdout: imagesNdjson() }
    const { fake } = stage({
      images: () => reply
    })
    const m = await openImages(fake)
    expect(imageLines(m)).toHaveLength(2)

    reply = { code: 1, stderr: '读不到镜像。' }
    await tap(m, 'images-refresh')
    expect(imageLines(m)).toHaveLength(2)
    expect(errorBar(m)).toContain('读不到镜像。')

    reply = { stdout: imagesNdjson() }
    await tap(m, 'images-refresh')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })

  it('IM-034 a refresh that has not landed does not stack a second one', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    const btn = m.field('images-refresh')
    expect(btn).not.toBeNull()

    await act(async () => {
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    await m.settle()

    expect(imagesCalls(fake)).toHaveLength(2) // one on entry + at most one from this tick
    expect(imageLines(m)).toHaveLength(2)
    m.unmount()
  })
})

describe('Finding an image needs no paging; the summary speaks the whole set', () => {
  it('IM-035 IM-038 typing filters without disturbing wslc, and the summary keeps the full-machine three numbers', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    const before = commands(fake).length

    expect(m.text()).toContain('2 images · 2 tagged · 1 used by containers')

    await m.type('Search repo / tag / ID', 'AAEF90')
    expect(imageLines(m)).toHaveLength(1)
    expect(lineOf(m, BUSY)).toContain(BUSY)
    expect(m.text()).toContain('2 images · 2 tagged · 1 used by containers')

    await m.type('Search repo / tag / ID', '')
    expect(imageLines(m)).toHaveLength(2)
    expect(commands(fake).length).toBe(before)
    m.unmount()
  })

  it('IM-036 when nothing matches', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    await m.type('Search repo / tag / ID', '根本没这个')

    expect(m.text()).toContain('No matching images')
    expect(errorBar(m)).toBe('')
    m.unmount()
  })

  it('IM-039 sitting on the page nothing changes on its own, and that sentence is visible', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    await m.settle(10)

    expect(m.text()).toContain('· Images do not change on their own; the list refreshes after a pull or a delete')
    expect(imagesCalls(fake)).toHaveLength(1)
    m.unmount()
  })
})

describe('Pull', () => {
  it('IM-008 IM-010 pulling emits only one pull <reference>; Enter works like the button', async () => {
    const { fake } = stage()
    const m = await openImages(fake)

    await typeRef(m, `  ${BUSY}  `)
    await act(async () => {
      pullBox(m).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await m.settle()

    expect(commands(fake)).toEqual([
      'wslc list -a --format json',
      'wslc images --format json',
      `wslc pull ${BUSY}`
    ])
    expect(m.text()).toContain(`Pulling ${BUSY}`)
    m.unmount()
  })

  it('IM-009 an empty box sends nothing at all', async () => {
    const { fake } = stage()
    const m = await openImages(fake)

    expect(removeBtn(m, BUSY)).toBeTruthy()
    await openPull(m)
    const box = pullBox(m)
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await m.settle()

    expect(m.text()).toContain('Enter an image reference to pull first, e.g. docker.1ms.run/library/redis:7.')
    expect(commands(fake)).toEqual(['wslc list -a --format json', 'wslc images --format json'])
    expect((m.field('images-pull') as HTMLButtonElement).disabled).toBe(true)
    m.unmount()
  })

  it('IM-011 a fresh download reports "Pulled", and the list refreshes exactly once more', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')
    const before = imagesCalls(fake).length

    held[0]!.ctl.exit({ code: 0, stdout: pullNew() })
    await m.settle()

    expect(okBar(m)).toBe(`Pulled ${BUSY}`)
    expect(imagesCalls(fake)).toHaveLength(before + 1)
    expect(errorBar(m)).toBe('')
    m.unmount()
  })

  it('IM-012 an already-current image reports "up to date", likewise one extra refresh', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')
    const before = imagesCalls(fake).length

    held[0]!.ctl.exit({ code: 0, stdout: pullUpToDate() })
    await m.settle()

    expect(okBar(m)).toBe(`${BUSY} is already up to date`)
    expect(okBar(m)).not.toContain('Pulled')
    expect(imagesCalls(fake)).toHaveLength(before + 1)
    m.unmount()
  })

  it('IM-013 with no Status line it still wraps up', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')

    held[0]!.ctl.exit({ code: 0, stdout: 'latest: Pulling from library/busybox\n' })
    await m.settle()

    expect(okBar(m)).toBe(`Pulled ${BUSY}`)
    expect(errorBar(m)).toBe('')
    m.unmount()
  })

  it('IM-014 a wrong pull can be cancelled, and cancelled means it never happened', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')
    const before = imagesCalls(fake).length

    await tap(m, 'images-cancel')
    await m.settle()

    expect(okBar(m)).toBe(`Cancelled pull of ${BUSY}`)
    expect(errorBar(m)).toBe('')
    expect(imagesCalls(fake)).toHaveLength(before)
    expect(m.container.querySelector('.wsld__bar--ok')?.textContent).toContain('Cancelled')
    m.unmount()
  })
})

describe('While pulling, the dialog shows it and its clock really runs', () => {
  /** The real pull output split into lines: this machine only dumps it at the end, so the test feeds it in chunks */
  const pullLines = (): string[] => pullNew().split(/\r?\n/).map((line) => line.replace(/\r$/, '')).filter((line) => line.length > 0)
  const NO_OUTPUT_NOTE = 'The wslc on this machine only reports detailed output once it finishes.'

  const cardStatus = (m: Mount): string => m.field('images-card-status')?.textContent ?? ''
  const cardLines = (m: Mount): string[] =>
    Array.from(m.field('images-card-output')?.querySelectorAll('p') ?? []).map((p) => p.textContent ?? '')

  /** Parked at the "pull in progress" beat: dialog open, reference typed, process started */
  async function pulling(): Promise<{ fake: TestAirship; m: Mount; ctl: JobCtl }> {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')
    return { fake, m, ctl: held[0]!.ctl }
  }

  /**
   * Same, but the stopwatch must be created under fake timers — once a timer is armed on the real clock,
   * switching to fake timers afterwards cannot advance it, so the clock switches before "Pull" is pressed,
   * and the press only needs microtasks to settle.
   */
  async function pullingOnFakeClock(): Promise<{ fake: TestAirship; m: Mount; ctl: JobCtl }> {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    vi.useFakeTimers()
    const pullBtn = m.field('images-pull')
    await act(async () => {
      pullBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    return { fake, m, ctl: held[0]!.ctl }
  }

  /** The waited time runs on a stopwatch, so only this family uses fake timers; settle() never finishes under them */
  const tick = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }

  it('IM-040 pressing Pull fills the dialog with the command line and the waited time', async () => {
    const { m } = await pulling()

    expect(m.field('images-card-command')?.textContent).toBe(`wslc pull ${BUSY}`)
    expect(cardStatus(m)).toBe('In progress · waited 0s')
    expect(cardLines(m)).toEqual([NO_OUTPUT_NOTE])
    expect(m.text()).not.toMatch(/\d%|layer complete/)
    m.unmount()
  })

  it('IM-041 the waited time advances second by second, and the page keeps only the newest number', async () => {
    const { m } = await pullingOnFakeClock()
    try {
      expect(cardStatus(m)).toBe('In progress · waited 0s')
      await tick(3000)
      expect(cardStatus(m)).toBe('In progress · waited 3s')
      await tick(2000)
      expect(cardStatus(m)).toBe('In progress · waited 5s')
    } finally {
      vi.useRealTimers()
    }
    m.unmount()
  })

  it('IM-042 past a minute it switches to minutes and seconds', async () => {
    const { m } = await pullingOnFakeClock()
    try {
      await tick(65_000)
      expect(cardStatus(m)).toBe('In progress · waited 1m 05s')
    } finally {
      vi.useRealTimers()
    }
    m.unmount()
  })

  it('IM-043 output lines appear verbatim as they arrive', async () => {
    const { m, ctl } = await pulling()
    const lines = pullLines()

    await act(async () => {
      ctl.chunk('stderr', `${lines.slice(0, 3).join('\r\n')}\r\n`)
    })
    expect(cardLines(m)).toEqual(lines.slice(0, 3))

    await act(async () => {
      ctl.chunk('stderr', `${lines.slice(3, 5).join('\r\n')}\r\n`)
    })
    expect(cardLines(m)).toEqual(lines.slice(0, 5))
    expect(cardLines(m)).not.toContain(NO_OUTPUT_NOTE)
    m.unmount()
  })

  it('IM-044 a line split across two chunks joins into one on screen', async () => {
    const { m, ctl } = await pulling()
    const [first] = pullLines()

    await act(async () => {
      ctl.chunk('stderr', first.slice(0, 8))
    })
    expect(cardLines(m)).toEqual([NO_OUTPUT_NOTE])

    await act(async () => {
      ctl.chunk('stderr', `${first.slice(8)}\r\n`)
    })
    expect(cardLines(m)).toEqual([first])
    m.unmount()
  })

  it('IM-045 the dialog\'s Cancel only shows while running, and pressing it cancels this round', async () => {
    const { fake, m } = await pulling()
    expect(m.field('images-cancel')).not.toBeNull()

    // the round being watched cannot be dismissed by accident: Esc leaves it in flight
    await m.key('Escape')
    expect(cardStatus(m)).toContain('In progress')

    await tap(m, 'images-cancel')
    expect(m.field('images-cancel')).toBeNull()
    expect(cardStatus(m)).toContain('Cancelled')
    expect(okBar(m)).toBe(`Cancelled pull of ${BUSY}`)
    expect(fake.backendCalls.some((call) => call.method === 'kill')).toBe(true)
    expect(imagesCalls(fake)).toHaveLength(1)
    m.unmount()
  })

  it('IM-046 after wrap-up the dialog does not close itself and the clock stops at that beat', async () => {
    const { m, ctl } = await pullingOnFakeClock()
    try {
      await tick(2000)
      await act(async () => {
        ctl.exit({ code: 0, stdout: 'Status: Downloaded newer image for ' + BUSY })
      })
      expect(cardStatus(m)).toBe('Done · took 2s')
      await tick(5000)
      expect(cardStatus(m)).toBe('Done · took 2s')
    } finally {
      vi.useRealTimers()
    }
    expect(okBar(m)).toBe(`Pulled ${BUSY}`)
    m.unmount()
  })

  it('IM-047 a failed pull stays in the dialog and says which step; after closing it the error bar persists', async () => {
    const { m, ctl } = await pulling()
    await act(async () => {
      ctl.chunk('stderr', 'latest: Pulling from library/busybox\r\n')
      ctl.exit({ code: 1, stderr: '错误：拉不下来\n错误代码： WSLC_E_PULL_FAILED\n' })
    })

    expect(cardStatus(m)).toContain('Failed')
    expect(m.text()).toContain('拉不下来')
    expect(errorBar(m)).toContain('拉不下来')
    // the corner × is the way out, named by the app's own word for closing
    expect(m.has('Close')).toBe(true)

    await m.press('Close')
    expect(m.field('images-card-status')).toBeNull()
    expect(errorBar(m)).toContain('拉不下来')
    m.unmount()
  })

  it('IM-048 the next round counts from zero, in this dialog or a reopened one, and reported outcomes stand', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)

    await tap(m, 'images-pull')
    await act(async () => {
      held[0]!.ctl.chunk('stderr', 'Everything up to date\r\n')
      held[0]!.ctl.exit({ code: 0, stdout: `Status: Image is up to date for ${BUSY}` })
    })
    const refreshed = imagesCalls(fake).length
    expect(okBar(m)).toBe(`${BUSY} is already up to date`)

    // the same dialog takes the next reference: the clock starts over, and no line is carried across
    await m.type('Image reference, e.g. docker.1ms.run/library/redis:7', FREE)
    await tap(m, 'images-pull')
    expect(cardStatus(m)).toBe('In progress · waited 0s')
    expect(cardLines(m)).toEqual([NO_OUTPUT_NOTE])
    await tap(m, 'images-cancel')
    await m.settle()
    expect(commands(fake).filter((line) => line.includes('pull'))).toHaveLength(2)
    expect(okBar(m)).toBe(`Cancelled pull of ${FREE}`)

    // closing it disturbs nothing already reported
    await m.key('Escape')
    expect(m.field('images-card-status')).toBeNull()
    expect(imagesCalls(fake)).toHaveLength(refreshed)
    expect(okBar(m)).toBe(`Cancelled pull of ${FREE}`)

    // reopened, the progress block starts empty and the third round counts from zero too
    await openPull(m)
    expect(m.field('images-card-status')).toBeNull()
    await tap(m, 'images-pull')
    expect(cardStatus(m)).toBe('In progress · waited 0s')
    expect(cardLines(m)).toEqual([NO_OUTPUT_NOTE])
    m.unmount()
  })
})

describe('Delete and force-delete', () => {
  it('IM-015 delete asks first, and an uncontested image says it only untags', async () => {
    const { fake } = stage()
    const m = await openImages(fake)
    const asked = askConfirm(false)

    await tap(m, `images-remove-${FREE}`)
    expect(asked[0]).toContain(`Delete image reference ${FREE}?`)
    expect(asked[0]).toContain('If this image has other tags, this step only untags the current one.')
    expect(asked[0]).not.toContain('will be refused')
    expect(commands(fake).filter((line) => line.includes('rmi'))).toEqual([])
    // the dialog retracts; list and notices stand perfectly still
    expect(imageLines(m)).toHaveLength(2)
    m.unmount()
  })

  it('IM-016 a referenced image says it all in the question, and pressing still emits no -f', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    const asked = askConfirm(true)

    await tap(m, `images-remove-${BUSY}`)
    expect(asked[0]).toContain('This image is referenced by 2 containers; a plain delete will be refused — you can then choose force delete.')
    expect(commands(fake)).toContain(`wslc rmi ${BUSY}`)
    expect(commands(fake)).not.toContain(`wslc rmi -f ${BUSY}`)
    expect(held).toHaveLength(1)
    m.unmount()
  })

  it('IM-017 a clean delete says so', async () => {
    const both = rows(imagesNdjson())
    let stdout = imagesNdjson()
    const { fake, held } = stage({
      images: () => ({ stdout })
    })
    const m = await openImages(fake)
    const before = imagesCalls(fake).length
    askConfirm(true)

    // the engine already removed it
    stdout = ndjson(both.filter((row) => row.Repository !== 'docker.1ms.run/library/hello-world'))
    await tap(m, `images-remove-${FREE}`)
    held[0]!.ctl.exit({ code: 0 })
    await m.settle()

    expect(okBar(m)).toBe(`Deleted ${FREE}`)
    expect(imagesCalls(fake)).toHaveLength(before + 1)
    expect(imageLines(m)).toHaveLength(1)
    expect(imageLines(m).join(' ')).not.toContain(FREE)
    m.unmount()
  })

  it('IM-018 IM-020 after a conflict refusal the row swaps its button, and the second press emits -f', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    askConfirm(true)

    await tap(m, `images-remove-${BUSY}`)
    held[0]!.ctl.exit({ code: 1, stderr: CONFLICT })
    await m.settle()

    expect(removeBtn(m, BUSY).getAttribute('title')).toBe('Force-delete image reference (wslc rmi -f)')
    expect(errorBar(m)).toContain(' This image is used by containers; click "Force delete" once more to remove it from disk.')
    expect(errorBar(m)).not.toContain('如果此错误是意外错误')

    // force-delete is a second explicit act: ask first, and answering "cancel" leaves wslc with nothing
    const asked = askConfirm(false)
    await tap(m, `images-remove-${BUSY}`)
    expect(asked[0]).toContain('Force-delete image')
    expect(asked[0]).toContain('this image is referenced by 2 containers; after the forced delete those containers will not be able to start again.')
    expect(commands(fake).filter((line) => line.includes('rmi'))).toEqual([`wslc rmi ${BUSY}`])

    askConfirm(true)
    await tap(m, `images-remove-${BUSY}`)
    expect(commands(fake)).toContain(`wslc rmi -f ${BUSY}`)
    expect(held).toHaveLength(2)
    m.unmount()
  })

  it('IM-019 other failures do not get this option', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    askConfirm(true)

    await tap(m, `images-remove-${BUSY}`)
    held[0]!.ctl.exit({ code: 1, stderr: NOT_FOUND })
    await m.settle()

    expect(removeBtn(m, BUSY).getAttribute('title')).toBe('Delete image reference (wslc rmi)')
    expect(errorBar(m)).toContain('未找到镜像')
    expect(errorBar(m)).toContain('WSLC_E_IMAGE_NOT_FOUND')
    expect(errorBar(m)).not.toContain('click "Force delete"')
    expect(errorBar(m)).not.toContain('如果此错误是意外错误')
    m.unmount()
  })

  it('IM-021 one reference per delete', async () => {
    const three = rows(twoTags())
    let stdout = twoTags()
    const { fake, held } = stage({ images: () => ({ stdout }) })
    const m = await openImages(fake)
    askConfirm(true)

    stdout = ndjson(three.filter((row) => row.Tag !== 'backup'))
    await tap(m, 'images-remove-docker.1ms.run/library/busybox:backup')
    held[0]!.ctl.exit({ code: 0 })
    await m.settle()

    const sent = commands(fake).filter((line) => line.includes('rmi'))
    expect(sent).toEqual(['wslc rmi docker.1ms.run/library/busybox:backup'])
    expect(imageLines(m).join(' ')).toContain(BUSY)
    expect(imageLines(m).join(' ')).not.toContain('docker.1ms.run/library/busybox:backup')
    m.unmount()
  })

  it('IM-022 an untagged image deletes itself', async () => {
    const { fake, held } = stage({ images: () => ({ stdout: imagesUntagged() }) })
    const m = await openImages(fake)
    askConfirm(true)

    await tap(m, `images-remove-${UNTAGGED_ID}`)
    expect(commands(fake)).toContain(`wslc rmi ${UNTAGGED_ID}`)
    expect(commands(fake).join(' ')).not.toContain('<none>')
    expect(held).toHaveLength(1)
    m.unmount()
  })

  it('IM-023 IM-024 a manual refresh keeps the force tier; once the conflict is gone it retracts', async () => {
    const both = rows(imagesNdjson())
    let stdout = imagesNdjson()
    const { fake, held } = stage({ images: () => ({ stdout }) })
    const m = await openImages(fake)
    askConfirm(true)

    await tap(m, `images-remove-${BUSY}`)
    held[0]!.ctl.exit({ code: 1, stderr: CONFLICT })
    await m.settle()
    expect(removeBtn(m, BUSY).getAttribute('title')).toBe('Force-delete image reference (wslc rmi -f)')

    // still referenced: before and after a refresh this button reads "Force-delete"
    await tap(m, 'images-refresh')
    expect(removeBtn(m, BUSY).getAttribute('title')).toBe('Force-delete image reference (wslc rmi -f)')

    // no container references it anymore: the destructive entry retracts
    stdout = ndjson(both.map((row) => ({ ...row, Containers: '0' })))
    await tap(m, 'images-refresh')
    expect(removeBtn(m, BUSY).getAttribute('title')).toBe('Delete image reference (wslc rmi)')
    expect(errorBar(m)).not.toContain('click "Force delete"')
    m.unmount()
  })
})

describe('One action at a time', () => {
  it('IM-025 IM-026 IM-027 while one action flies the whole page freezes, and normal service resumes after wrap-up', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')

    // pull in progress: that button became "Cancel" and every other action is locked
    expect(m.field('images-pull')).toBeNull()
    expect(m.field('images-cancel')).not.toBeNull()
    expect(removeBtn(m, BUSY).disabled).toBe(true)
    expect(removeBtn(m, FREE).disabled).toBe(true)
    expect((m.field('images-refresh') as HTMLButtonElement).disabled).toBe(true)

    const before = commands(fake).length
    await tap(m, 'images-refresh')
    await tap(m, `images-remove-${FREE}`)
    expect(commands(fake).length).toBe(before)
    expect(imagesCalls(fake)).toHaveLength(1)

    held[0]!.ctl.exit({ code: 0, stdout: pullUpToDate() })
    await m.settle()
    expect((m.field('images-refresh') as HTMLButtonElement).disabled).toBe(false)
    expect(m.field('images-pull')).not.toBeNull()
    expect(removeBtn(m, BUSY).disabled).toBe(false)

    await tap(m, 'images-refresh')
    expect(imagesCalls(fake).length).toBeGreaterThan(1)
    m.unmount()
  })

  it('IM-028 IM-029 starting a new action clears the old notice, and a failure speaks one cleaned sentence', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    askConfirm(true)

    // leave an old green notice behind first
    await typeRef(m, BUSY)
    await tap(m, 'images-pull')
    held[0]!.ctl.exit({ code: 0, stdout: pullUpToDate() })
    await m.settle()
    expect(okBar(m)).toContain('up to date')

    // start the next one: old and new never share the screen
    await tap(m, `images-remove-${BUSY}`)
    expect(okBar(m)).toBe('')
    expect(errorBar(m)).toBe('')

    held[1]!.ctl.exit({ code: 1, stderr: NOT_FOUND })
    await m.settle()
    expect(errorBar(m)).toContain('未找到镜像')
    expect(errorBar(m)).not.toContain('如果此错误是意外错误')
    expect(okBar(m)).toBe('')
    m.unmount()
  })

  it('IM-049 only the row under delete spins', async () => {
    const { fake, held } = stage()
    const m = await openImages(fake)
    askConfirm(true)

    expect(spinningRows(m)).toEqual([])

    // a pull spins next to the pull line, never an image row
    await typeRef(m, FREE)
    await tap(m, 'images-pull')
    expect(spinningRows(m)).toEqual([])
    held[0]!.ctl.exit({ code: 0, stdout: pullUpToDate() })
    await m.settle()

    await tap(m, `images-remove-${BUSY}`)
    expect(spinningRows(m)).toEqual([expect.stringContaining(BUSY)])
    held[1]!.ctl.exit({ code: 0 })
    await m.settle()
    expect(spinningRows(m)).toEqual([])
    m.unmount()
  })
})
