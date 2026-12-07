// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  askConfirm,
  commands,
  makeFake,
  mountWsld,
  ndjson,
  rows,
  tap,
  twoContainers,
  unmountAll,
  type JobCall,
  type JobCtl,
} from './support'
import type { TestAirship } from '@airship/sdk/testing'
import type { Mount } from '@airship/sdk/testing'

/**
 * CA-001 ~ CA-024: the four actions on a container.
 *
 * The four actions run as streaming jobs, so the "in progress" stretch is driven by the test:
 * the stand-in hands out the ctl — when the job ends and with what exit code is pressed by the test.
 */

const RUNNING_ID = 'bbbb22222222' // zeta, running
const STOPPED_ID = 'aaaa11111111' // alpha, stopped

/** Streaming jobs held back from finishing */
interface Held {
  call: JobCall
  ctl: JobCtl
}

function stage(stdout = twoContainers()): { fake: TestAirship; held: Held[] } {
  const held: Held[] = []
  const fake = makeFake({
    run: (args) => (args[0] === 'list' ? { stdout } : {}),
    start: (call, ctl) => {
      held.push({ call, ctl })
    }
  })
  return { fake, held }
}

async function open(fake: TestAirship, name = 'zeta'): Promise<Mount> {
  const m = await mountWsld(fake)
  await m.settle()
  await m.press(name)
  return m
}

const isDisabled = (m: Mount, name: string): boolean => {
  const el = m.field(name)
  if (!el) throw new Error(`No control named "${name}" found on screen`)
  return (el as HTMLButtonElement).disabled === true
}

/** Container rows that spin a busy indicator right now */
const spinningRows = (m: Mount): string[] =>
  Array.from(m.container.querySelectorAll('.wsld__row'))
    .filter((row) => row.querySelector('[role="status"]') !== null)
    .map((row) => row.textContent ?? '')

const REFUSED = [
  `无法删除容器 '${RUNNING_ID}'：容器正在运行。`,
  '错误代码： WSLC_E_CONTAINER_IS_RUNNING',
  '如果此错误是意外错误，请考虑搜索现有问题或在 https://github.com/microsoft/WSL/issues 提交新问题。'
].join('\n')

// Every case starts from a clean UI: a failing case never leaves wreckage for the next one
afterEach(() => {
  unmountAll()
})

describe('The four buttons map one-to-one onto wslc subcommands', () => {
  it('CA-001 start emits only one start <ID> and asks nothing', async () => {
    const { fake, held } = stage()
    const m = await open(fake, 'alpha')
    const asked = askConfirm(true)

    await tap(m, `row-start-${STOPPED_ID}`)
    expect(commands(fake).filter((line) => !line.includes('list -a'))).toEqual([`wslc start ${STOPPED_ID}`])
    expect(held).toHaveLength(1)
    // starting interrupts nothing, so no confirm dialog pops
    expect(asked).toEqual([])
    m.unmount()
  })

  it('CA-002 CA-020 stop emits only one stop <ID>, asking first', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    const asked = askConfirm(true)

    await tap(m, 'detail-stop')
    expect(commands(fake).filter((line) => !line.includes('list -a'))).toEqual([`wslc stop ${RUNNING_ID}`])
    expect(held).toHaveLength(1)
    expect(asked[0]).toContain(`Stop container zeta? The processes running inside will be terminated (wslc stop).`)
    m.unmount()
  })

  it('CA-003 CA-021 restart emits only one restart <ID>, and the question says processes will interrupt', async () => {
    const { fake } = stage()
    const m = await open(fake)
    const asked = askConfirm(true)

    await tap(m, 'detail-restart')
    expect(commands(fake).filter((line) => !line.includes('list -a'))).toEqual([`wslc restart ${RUNNING_ID}`])
    expect(asked[0]).toContain('Restart container zeta? Processes inside the container will be interrupted during the restart (wslc restart).')
    m.unmount()
  })

  it('CA-004 CA-018 deleting a stopped container emits remove <ID>, the question holds only that one sentence', async () => {
    const { fake } = stage()
    const m = await open(fake, 'alpha')
    const asked = askConfirm(true)

    await tap(m, 'detail-remove')
    expect(commands(fake).filter((line) => !line.includes('list -a'))).toEqual([`wslc remove ${STOPPED_ID}`])
    expect(asked[0]).toContain('Delete container alpha? This action cannot be undone.')
    expect(asked[0]).not.toContain('force-stopped and deleted')
    m.unmount()
  })

  it('CA-005 CA-019 deleting a running container emits remove -f <ID>, the question gains one sentence', async () => {
    const { fake } = stage()
    const m = await open(fake)
    const asked = askConfirm(true)

    await tap(m, 'detail-remove')
    expect(commands(fake).filter((line) => !line.includes('list -a'))).toEqual([`wslc remove -f ${RUNNING_ID}`])
    expect(asked[0]).toContain('This container is running; it will be force-stopped and deleted (wslc remove -f).')
    m.unmount()
  })

  it('CA-006 ids are read, not names: a row without a name is still operable', async () => {
    const base = rows(twoContainers())[1]!
    const nameless = ndjson([{ ...base, Names: '' }])
    const fake = makeFake({ run: () => ({ stdout: nameless }) })
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)

    // the row is addressable only by ID now
    expect(m.has(STOPPED_ID)).toBe(true)
    await m.press(STOPPED_ID)
    await tap(m, 'detail-restart')

    const sent = commands(fake).filter((line) => !line.includes('list -a'))
    expect(sent).toEqual([`wslc restart ${STOPPED_ID}`])
    m.unmount()
  })

  it('CA-007 an empty ID starts no process; the UI stays where it was', async () => {
    const base = rows(twoContainers())[1]!
    const noId = ndjson([{ ...base, ID: '', Names: '没标识' }])
    const fake = makeFake({ run: () => ({ stdout: noId }) })
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)
    await m.press('没标识')

    await tap(m, 'detail-start')
    // no command was emitted at all (only the opening read)
    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    expect(m.text()).toContain('Container ID must not be empty.')
    expect(m.container.querySelector('.wsld__title')?.textContent).toBe('没标识')
    m.unmount()
  })
})

describe('Globally one action in flight at a time', () => {
  it('CA-008 while an action runs all action buttons and refresh are locked; that row spins', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    askConfirm(true)

    expect(spinningRows(m)).toEqual([])
    await tap(m, 'detail-stop')
    expect(held).toHaveLength(1)

    for (const name of ['detail-start', 'detail-stop', 'detail-restart', 'detail-remove', 'containers-refresh', `row-start-${STOPPED_ID}`]) {
      expect(isDisabled(m, name), `"${name}" should be unclickable`).toBe(true)
    }
    // only the row that started the operation spins; the other row stays quiet
    expect(spinningRows(m)).toEqual([expect.stringContaining('zeta')])
    m.unmount()
  })

  it('CA-009 a second trigger is swallowed; wslc hears only one command', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    askConfirm(true)

    await tap(m, 'detail-stop')
    const before = commands(fake).length
    await tap(m, 'detail-restart')
    await tap(m, 'detail-stop')

    expect(commands(fake).length).toBe(before)
    expect(held).toHaveLength(1)
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()

    // once the first action finishes, the buttons all return to enabled
    held[0]!.ctl.exit({ code: 0 })
    await m.settle()
    expect(isDisabled(m, 'detail-restart')).toBe(false)
    m.unmount()
  })

  it('CA-010 no wslc list during an action; refreshing works normally afterwards', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    askConfirm(true)

    await tap(m, 'detail-stop')
    const before = commands(fake).filter((line) => line.includes('list -a')).length
    await tap(m, 'containers-refresh')
    expect(commands(fake).filter((line) => line.includes('list -a')).length).toBe(before)

    held[0]!.ctl.exit({ code: 1, stderr: REFUSED })
    await m.settle()
    await tap(m, 'containers-refresh')
    expect(commands(fake).filter((line) => line.includes('list -a')).length).toBe(before + 1)
    m.unmount()
  })
})

describe('Success refreshes once; failure stands in place', () => {
  it('CA-011 action succeeds → the list gets one extra refresh and states follow', async () => {
    const running = rows(twoContainers())
    let stdout = ndjson(running)
    const held: Held[] = []
    const fake = makeFake({
      run: () => ({ stdout }),
      start: (_call, ctl) => {
        held.push({ call: _call, ctl })
      }
    })
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)
    await m.press('zeta')

    // once the action completes the engine has it stopped: the next read returns it as exited
    stdout = ndjson(running.map((row) => ({ ...row, State: row.ID === RUNNING_ID ? 'exited' : row.State })))
    const before = commands(fake).filter((line) => line.includes('list -a')).length

    await tap(m, 'detail-stop')
    held[0]!.ctl.exit({ code: 0 })
    await m.settle()

    expect(commands(fake).filter((line) => line.includes('list -a')).length).toBe(before + 1)
    expect(m.text()).toContain('2 containers · 0 running')
    expect(m.container.querySelector('.wsld__badge')?.textContent).toBe('Stopped')
    m.unmount()
  })

  it('CA-012 delete succeeds → the row vanishes and the detail retracts', async () => {
    const both = rows(twoContainers())
    let stdout = ndjson(both)
    const held: Held[] = []
    const fake = makeFake({
      run: () => ({ stdout }),
      start: (call, ctl) => {
        held.push({ call, ctl })
      }
    })
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)
    await m.press('alpha')

    stdout = ndjson(both.filter((row) => row.ID !== STOPPED_ID))
    await tap(m, 'detail-remove')
    held[0]!.ctl.exit({ code: 0 })
    await m.settle()

    expect(commands(fake)).toContain(`wslc remove ${STOPPED_ID}`)
    expect(m.container.querySelector('.wsld__row-name')?.textContent).toBe('zeta')
    expect(rowNames(m)).toEqual(['zeta'])
    expect(m.container.querySelector('.wsld__detail')?.textContent).toContain('Select a container on the left to see its details')
    m.unmount()
  })

  it('CA-013 CA-014 action fails → no extra refresh, and the error bar recites the engine\'s refusal', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    askConfirm(true)
    const before = commands(fake).filter((line) => line.includes('list -a')).length

    await tap(m, 'detail-remove')
    held[0]!.ctl.exit({ code: 1, stderr: REFUSED })
    await m.settle()

    expect(commands(fake).filter((line) => line.includes('list -a')).length).toBe(before)
    const bar = m.container.querySelector('.wsld__bar--error')?.textContent ?? ''
    expect(bar).toContain(`无法删除容器 '${RUNNING_ID}'：容器正在运行。`)
    expect(bar).toContain('错误代码： WSLC_E_CONTAINER_IS_RUNNING')
    expect(bar).not.toContain('如果此错误是意外错误')
    // the list still shows the last successfully read state
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])
    m.unmount()
  })
})

describe('Button availability is only a UX nicety', () => {
  it('CA-015 CA-016 CA-017 a running container blocks start, a stopped one blocks stop; restart and delete are always clickable', async () => {
    const { fake } = stage()
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)

    await m.press('zeta')
    expect(isDisabled(m, 'detail-start')).toBe(true)
    expect(isDisabled(m, 'detail-stop')).toBe(false)
    expect(isDisabled(m, 'detail-restart')).toBe(false)
    expect(isDisabled(m, 'detail-remove')).toBe(false)
    // the stopped row's "Start" is still clickable
    expect(isDisabled(m, `row-start-${STOPPED_ID}`)).toBe(false)

    await m.press('alpha')
    expect(isDisabled(m, 'detail-stop')).toBe(true)
    expect(isDisabled(m, 'detail-start')).toBe(false)
    expect(isDisabled(m, 'detail-restart')).toBe(false)
    expect(isDisabled(m, 'detail-remove')).toBe(false)
    m.unmount()
  })

  it('CA-022 answering "cancel" changes nothing', async () => {
    const { fake, held } = stage()
    const m = await open(fake)
    const asked = askConfirm(false)

    await tap(m, 'detail-remove')
    expect(asked.length).toBe(1)
    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    expect(held).toHaveLength(0)
    // neither the selected row nor the detail moved
    expect(m.container.querySelector('.wsld__title')?.textContent).toBe('zeta')
    expect(isDisabled(m, 'detail-restart')).toBe(false)
    m.unmount()
  })
})

describe('Rows persist by ID, and the UI offers exactly these four actions', () => {
  it('CA-023 refresh does not rebuild rows: it is still the same UI element', async () => {
    const { fake } = stage()
    const m = await mountWsld(fake)
    await m.settle()

    const before = m.container.querySelector('.wsld__row')
    expect(before?.textContent).toContain('zeta')

    await tap(m, 'containers-refresh')
    const after = m.container.querySelector('.wsld__row')
    expect(after).toBe(before)
    expect(after?.textContent).toContain('zeta')
    m.unmount()
  })

  it('CA-024 no force-kill is findable, and no batch either', async () => {
    const { fake } = stage()
    const m = await mountWsld(fake)
    await m.settle()
    askConfirm(true)
    await m.press('zeta')

    const visible = m.text()
    expect(visible).not.toMatch(/kill|强杀/)
    expect(visible).not.toMatch(/batch|bulk/)
    // no checkboxes on rows or in the detail head: every operation applies to one container at a time
    expect(m.container.querySelectorAll('.wsld__row input[type=checkbox]')).toHaveLength(0)
    expect(m.container.querySelectorAll('.wsld__detail-head input[type=checkbox]')).toHaveLength(0)
    m.unmount()
  })
})

const rowNames = (m: Mount): string[] =>
  Array.from(m.container.querySelectorAll('.wsld__row-name')).map((el) => el.textContent ?? '')
