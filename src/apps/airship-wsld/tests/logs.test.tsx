// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  commands,
  listEmpty,
  listRunning,
  logsNotFound,
  logsPlain,
  logsStamped,
  makeFake,
  mountWsld,
  ndjson,
  rows,
  tap,
  twoContainers,
  unmountAll,
  askConfirm,
  type JobCall,
  type JobCtl,
} from './support'
import type { TestAirship } from '@airship/sdk/testing'
import type { Mount } from '@airship/sdk/testing'
import type { WslcResult } from '../cli'

/**
 * WL-001 ~ WL-028: the "Logs" tab of the container detail.
 *
 * The one-shot read goes through the `run` answer; live goes through a streaming job whose lines
 * are fed in chunk by chunk — when it ends and with what exit code is decided by the test.
 */

const RUNNING_ID = 'bbbb22222222' // zeta, running
const STOPPED_ID = 'aaaa11111111' // alpha, stopped

interface Held {
  call: JobCall
  ctl: JobCtl
}

function stage(setup: { list?: () => string; logs?: () => Partial<WslcResult> } = {}) {
  const held: Held[] = []
  const fake = makeFake({
    run: (args) => {
      if (args[0] === 'logs') return setup.logs?.() ?? { stdout: logsPlain() }
      return { stdout: setup.list?.() ?? twoContainers() }
    },
    start: (call, ctl) => {
      held.push({ call, ctl })
    }
  })
  return { fake, held }
}

/** Park on a container's "Logs" tab */
async function openLogs(fake: TestAirship, name = 'zeta'): Promise<Mount> {
  const m = await mountWsld(fake)
  await m.settle()
  await m.press(name)
  await tap(m, 'tab-logs')
  await m.settle()
  return m
}

const logText = (m: Mount): string => m.container.querySelector('.wsld__logs')?.textContent ?? ''
const logFoot = (m: Mount): string => m.container.querySelector('.wsld__logfoot')?.textContent ?? ''
const notice = (m: Mount): string => m.container.querySelector('.wsld__notice')?.textContent ?? ''
const logCalls = (fake: TestAirship): string[] =>
  commands(fake).filter((line) => line.startsWith('wslc logs') || line.includes(' logs '))

async function check(m: Mount, name: string): Promise<void> {
  const box = m.field(name) as HTMLInputElement | null
  if (!box) throw new Error(`No checkbox named "${name}" found on screen`)
  await act(async () => {
    box.click()
  })
  await m.settle()
}

afterEach(() => {
  unmountAll()
})

describe('Each reading mode builds its own command', () => {
  it('WL-001 "View logs" builds a one-shot command', async () => {
    const { fake } = stage()
    const m = await openLogs(fake)

    await check(m, 'Show timestamps')
    await m.select('Lines', '500')
    await tap(m, 'logs-view')

    expect(logCalls(fake)).toEqual([`wslc logs -t -n 500 ${RUNNING_ID}`])
    m.unmount()
  })

  it('WL-002 selecting "All" emits no -n', async () => {
    const { fake } = stage()
    const m = await openLogs(fake)

    await m.select('Lines', '0')
    await tap(m, 'logs-view')

    expect(logCalls(fake)).toEqual([`wslc logs ${RUNNING_ID}`])
    m.unmount()
  })

  it('WL-003 "Live logs" builds a follow command with a start point, and no -n', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    const before = Math.floor(Date.now() / 1000)

    await check(m, 'Show timestamps')
    await tap(m, 'logs-live')

    expect(held).toHaveLength(1)
    const line = `wslc ${held[0]!.call.args.join(' ')}`
    const since = Number(/--since (\d+)/.exec(line)?.[1])
    expect(line).toMatch(new RegExp(`^wslc logs -f -t --since \\d+ ${RUNNING_ID}$`))
    expect(Number.isFinite(since) && since >= before).toBe(true)
    expect(line).not.toContain('-n')
    m.unmount()
  })

  it('WL-004 without the timestamp tick, neither command carries -t', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)

    await tap(m, 'logs-view')
    expect(logCalls(fake)).toEqual([`wslc logs -n 200 ${RUNNING_ID}`])

    await tap(m, 'logs-live')
    const follow = `wslc ${held[0]!.call.args.join(' ')}`
    expect(follow).toMatch(new RegExp(`^wslc logs -f --since \\d+ ${RUNNING_ID}$`))
    expect(follow).not.toContain('-t')
    m.unmount()
  })

  it('WL-005 an empty container reference starts no process', async () => {
    const base = rows(listRunning())[0]!
    const noId = ndjson([{ ...base, ID: '' }])
    const { fake } = stage({ list: () => noId })
    const m = await mountWsld(fake)
    await m.settle()
    await m.press('probe1')
    await tap(m, 'tab-logs')
    await m.settle()

    await tap(m, 'logs-view')
    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    expect(notice(m)).toContain('Container reference must not be empty.')

    await tap(m, 'logs-live')
    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    m.unmount()
  })

  it('WL-007 the line count can only be picked from fixed tiers', async () => {
    const { fake } = stage()
    const m = await openLogs(fake)
    const sel = m.field('Lines') as HTMLSelectElement

    expect(Array.from(sel.options).map((o) => o.textContent)).toEqual([
      'Last 100 lines',
      'Last 200 lines',
      'Last 500 lines',
      'Last 1000 lines',
      'Last 2000 lines',
      'All'
    ])
    expect(sel.value).toBe('200')
    // the box offers nowhere to type a number: on the whole bar only the checkboxes are inputs
    const freeText = Array.from(m.container.querySelectorAll<HTMLInputElement>('.wsld__logbar input')).filter(
      (input) => input.type !== 'checkbox'
    )
    expect(freeText).toEqual([])
    m.unmount()
  })
})

describe('Log text enters the UI', () => {
  it('WL-008 blank lines in the middle stay; the trailing empty tail is not a line', async () => {
    const { fake } = stage({ logs: () => ({ stdout: '第一行\n\n第三行\n\n' }) })
    const m = await openLogs(fake)

    await tap(m, 'logs-view')
    expect(logText(m)).toBe('第一行\n\n第三行')
    expect(logFoot(m)).toContain('3 lines')
    m.unmount()
  })

  it('WL-009 an over-long line is truncated with a visible note', async () => {
    const long = 'x'.repeat(5000)
    const { fake } = stage({ logs: () => ({ stdout: `${long}\n短行\n` }) })
    const m = await openLogs(fake)

    await tap(m, 'logs-view')
    const shown = logText(m).split('\n')[0]!
    expect(shown.endsWith('… (this line is too long, display truncated)')).toBe(true)
    expect(shown.length).toBe(4000 + '… (this line is too long, display truncated)'.length)
    expect(logText(m)).toContain('短行')
    m.unmount()
  })

  it('WL-010 WL-011 the line head is touched only with -t; unparseable lines stand as-is', async () => {
    const { fake } = stage({ logs: () => ({ stdout: logsStamped() }) })
    const m = await openLogs(fake)
    await check(m, 'Show timestamps')

    await tap(m, 'logs-view')
    const first = logText(m).split('\n')[0]!
    expect(first).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3} log line 741 at 1791805726$/)
    expect(first).not.toContain('2026-10-12T')
    m.unmount()

    const plain = stage({ logs: () => ({ stdout: logsPlain() }) })
    const m2 = await openLogs(plain.fake)
    await check(m2, 'Show timestamps')
    await tap(m2, 'logs-view')
    // the line head is not a timestamp: not one character changes
    expect(logText(m2).split('\n')[0]).toBe('log line 741 at 1791805726')
    m2.unmount()
  })

  it('WL-015 empty output shows the "no output" sentence, with no error bar', async () => {
    const { fake } = stage({ logs: () => ({ code: 0, stdout: '' }) })
    const m = await openLogs(fake)

    await tap(m, 'logs-view')
    expect(notice(m)).toContain('This container has no output so far.')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })

  it('WL-016 a failed read gives plain words; the log text area stays unpolluted', async () => {
    let reply: () => Partial<WslcResult> = () => ({ stdout: '先读到的两行\n第二行\n' })
    const { fake } = stage({ logs: () => reply() })
    const m = await openLogs(fake)
    await tap(m, 'logs-view')
    expect(logText(m)).toContain('先读到的两行')

    reply = () => ({ code: 1, stderr: logsNotFound() })
    await tap(m, 'logs-view')
    expect(notice(m)).toContain('找不到容器')
    expect(notice(m)).toContain('WSLC_E_CONTAINER_NOT_FOUND')
    expect(notice(m)).not.toContain('如果此错误是意外错误')
    // the error text was not pasted in as log lines; the area still holds the two pre-failure lines
    expect(logText(m)).toBe('先读到的两行\n第二行')
    m.unmount()
  })
})

describe('Live output reaches the screen line by line', () => {
  it('WL-012 WL-013 lines grow one by one; the half line holds no place', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')
    const ctl = held[0]!.ctl

    ctl.chunk('stdout', 'line1\nline2\nline3-par')
    await m.settle()
    expect(logText(m)).toBe('line1\nline2')
    expect(logFoot(m)).toContain('2 lines')
    expect(logFoot(m)).toMatch(/last loaded \d{2}:\d{2}:\d{2}/)

    ctl.chunk('stdout', 'tial\nline4\n')
    await m.settle()
    expect(logText(m)).toBe('line1\nline2\nline3-partial\nline4')
    expect(logFoot(m)).toContain('4 lines')
    m.unmount()
  })

  it('WL-014 past two thousand lines the oldest are dropped, and the count is spoken', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')

    const many = Array.from({ length: 2001 }, (_unused, i) => `第 ${i + 1} 行`).join('\n')
    held[0]!.ctl.chunk('stdout', `${many}\n`)
    await m.settle()

    expect(logFoot(m)).toContain('2000 lines')
    expect(logFoot(m)).toContain('dropped the oldest 1 lines')
    expect(logText(m)).not.toContain('第 1 行')
    expect(logText(m)).toContain('第 2001 行')
    m.unmount()
  })

  it('WL-017 while a read runs all log buttons freeze; no second logs process starts', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')

    expect((m.field('logs-view') as HTMLButtonElement).disabled).toBe(true)
    expect((m.field('logs-live') as HTMLButtonElement).disabled).toBe(true)
    expect((m.field('Lines') as HTMLSelectElement).disabled).toBe(true)
    expect((m.field('Show timestamps') as HTMLInputElement).disabled).toBe(true)
    expect(m.container.querySelector('.wsld__logbar .spinner')).not.toBeNull()

    const before = commands(fake).length
    await tap(m, 'logs-view')
    await tap(m, 'logs-live')
    expect(commands(fake).length).toBe(before)
    expect(held).toHaveLength(1)

    held[0]!.ctl.exit({ code: 0 })
    await m.settle()
    expect((m.field('logs-view') as HTMLButtonElement).disabled).toBe(false)
    m.unmount()
  })

  it('WL-021 "Stop live" stops the feed without clearing it', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '已经看见的一行\n还有一行\n')
    await m.settle()

    await tap(m, 'logs-stop-live')
    await m.settle()

    expect(notice(m)).toContain('Live logs stopped.')
    expect(logText(m)).toBe('已经看见的一行\n还有一行')
    expect(held).toHaveLength(1)
    m.unmount()
  })

  it('WL-020 the screen is wiped clean before live starts', async () => {
    const { fake, held } = stage({ logs: () => ({ stdout: '旧的历史一\n旧的历史二\n' }) })
    const m = await openLogs(fake)

    await tap(m, 'logs-view')
    expect(logText(m)).toContain('旧的历史一')

    await tap(m, 'logs-live')
    expect(logText(m)).toBe('')
    expect(logFoot(m)).toContain('0 lines')

    held[0]!.ctl.chunk('stdout', '新的这一行\n')
    await m.settle()
    expect(logText(m)).toBe('新的这一行')
    m.unmount()
  })
})

describe('How a live session wraps up', () => {
  it('WL-022 ends naturally → says it probably means the container stopped', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '容器吐的一行\n')
    await m.settle()

    held[0]!.ctl.exit({ code: 0 })
    await m.settle()
    expect(notice(m)).toContain('Live logs ended (the container has probably stopped).')
    expect(logText(m)).toBe('容器吐的一行')
    m.unmount()
  })

  it('WL-023 not a single line arrived the whole way', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')

    held[0]!.ctl.exit({ code: 0 })
    await m.settle()
    expect(notice(m)).toContain('Live logs ended; no new lines arrived.')
    m.unmount()
  })

  it('WL-024 a read failure inside a live session', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')

    held[0]!.ctl.exit({ code: 1, stderr: logsNotFound() })
    await m.settle()
    expect(notice(m)).toContain('找不到容器')
    expect(notice(m)).toContain('WSLC_E_CONTAINER_NOT_FOUND')
    expect(notice(m)).not.toContain('probably stopped')
    m.unmount()
  })
})

describe('Only a running container can go live; sessions stay in their own lanes', () => {
  it('WL-018 a stopped container cannot start live, but can still page through history', async () => {
    const { fake } = stage()
    const m = await openLogs(fake, 'alpha')

    expect((m.field('logs-live') as HTMLButtonElement).disabled).toBe(true)
    expect(m.field('logs-live')?.getAttribute('title')).toContain(
      'The container is not running, so live logs are unavailable; use "View logs" for the history.'
    )

    await tap(m, 'logs-view')
    expect(logText(m)).toContain('log line 741')
    expect(commands(fake)).toEqual([
      'wslc list -a --format json',
      `wslc logs -n 200 ${STOPPED_ID}`
    ])
    m.unmount()
  })

  it('WL-019 live availability tracks the running state; a running session wraps up in place', async () => {
    let list = twoContainers()
    const running = rows(twoContainers())
    const held: Held[] = []
    const fake = makeFake({
      run: (args) => (args[0] === 'logs' ? { stdout: '' } : { stdout: list }),
      start: (call, ctl) => {
        held.push({ call, ctl })
      }
    })
    const m = await mountWsld(fake)
    await m.settle()
    await m.press('zeta')
    await tap(m, 'tab-logs')
    await m.settle()
    askConfirm(true)

    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '实时收到的一行\n')
    await m.settle()
    expect((m.field('logs-live') as HTMLButtonElement).classList.contains('btn--primary')).toBe(true)

    // one stop action finishes and the list read back says it is stopped now
    list = ndjson(running.map((row) => ({ ...row, State: 'exited' })))
    await tap(m, 'detail-stop')
    held[1]!.ctl.exit({ code: 0 })
    await m.settle()

    expect((m.field('logs-live') as HTMLButtonElement).disabled).toBe(true)
    expect(m.field('logs-live')?.getAttribute('title')).toContain('The container is not running')
    expect(notice(m)).toContain('Live logs stopped.')
    expect(logText(m)).toContain('实时收到的一行')
    m.unmount()
  })

  it('WL-025 switching containers packs up the old session at once', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '旧容器的一行\n')
    await m.settle()

    await m.press('alpha')
    await m.settle()

    expect(logText(m)).toBe('')
    expect(logFoot(m)).toContain('0 lines')
    expect((m.field('logs-live') as HTMLButtonElement).disabled).toBe(true)
    // the old live session was killed: a new live press carries the new container's id, which is stopped, so no process starts
    await tap(m, 'logs-live')
    expect(held).toHaveLength(1)
    m.unmount()
  })

  it('WL-026 tabbing to "Basic info" only stops live, never clears the screen', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '切走之前的一行\n')
    await m.settle()

    await tap(m, 'tab-detail')
    await m.settle()
    expect(held).toHaveLength(1)
    expect(commands(fake).filter((line) => line.includes(' logs '))).toHaveLength(1)

    await tap(m, 'tab-logs')
    await m.settle()
    expect(logText(m)).toBe('切走之前的一行')
    expect(commands(fake).filter((line) => line.includes(' logs '))).toHaveLength(1)
    m.unmount()
  })

  it('WL-027 WL-028 auto-scroll is on by default; off does not block new lines', async () => {
    const { fake, held } = stage()
    const m = await openLogs(fake)
    expect((m.field('Auto-scroll to bottom') as HTMLInputElement).checked).toBe(true)

    await check(m, 'Auto-scroll to bottom')
    await tap(m, 'logs-live')
    held[0]!.ctl.chunk('stdout', '关掉自动滚之后来的行\n')
    await m.settle()

    expect(logText(m)).toContain('关掉自动滚之后来的行')
    expect(logFoot(m)).toContain('1 lines')
    m.unmount()
  })

  it('a one-shot read on the real sample: all six lines, same order', async () => {
    const { fake } = stage({ logs: () => ({ stdout: logsStamped() }) })
    const m = await openLogs(fake)
    await tap(m, 'logs-view')

    expect(logText(m).split('\n')).toHaveLength(6)
    expect(logText(m).split('\n')[5]).toContain('log line 746 at 1791805731')
    m.unmount()
  })

  it('with no container at all, the logs side never appears', async () => {
    const { fake } = stage({ list: () => listEmpty() })
    const m = await mountWsld(fake)
    await m.settle()

    expect(m.field('logs-view')).toBeNull()
    expect(m.field('logs-live')).toBeNull()
    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    m.unmount()
  })
})
