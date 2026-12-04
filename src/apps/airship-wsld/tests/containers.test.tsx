// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  commands,
  listEmpty,
  listExited,
  listPorts,
  listRunning,
  logsNotFound,
  makeFake,
  mountWsld,
  ndjson,
  rows,
  tap,
  twoContainers,
  unmountAll
} from './support'
import type { Mount } from '@airship/sdk/testing'

/**
 * CL-001 ~ CL-029: the container list on the Containers page and the detail pane after a row is clicked.
 *
 * Every case really renders and really clicks: command lines go through `commands(fake)`, words go through the UI text.
 * Container and image data are always derived from wslc 3.0.1 real samples (see tests/fixtures/).
 */

/** Build a fake runtime answering `wslc list -a --format json` */
async function mountList(stdout: string, extra: { code?: number; stderr?: string } = {}): Promise<Mount> {
  const fake = makeFake({
    run: (args) =>
      args[0] === 'list' ? { code: extra.code ?? 0, stdout, stderr: extra.stderr ?? '' } : {}
  })
  const m = await mountWsld(fake)
  await m.settle()
  return m
}

const rowNames = (m: Mount): string[] =>
  Array.from(m.container.querySelectorAll('.wsld__row-name')).map((el) => el.textContent ?? '')

const rowOf = (m: Mount, name: string): HTMLElement => {
  const hit = Array.from(m.container.querySelectorAll<HTMLElement>('.wsld__row')).find(
    (el) => (el.querySelector('.wsld__row-name')?.textContent ?? '') === name
  )
  if (!hit) throw new Error(`No row named "${name}" in the list`)
  return hit
}

const valueOf = (m: Mount, label: string): string => {
  const key = Array.from(m.container.querySelectorAll<HTMLElement>('dt')).find(
    (el) => el.textContent === label
  )
  if (!key) throw new Error(`Detail has no field named "${label}"`)
  return key.nextElementSibling?.textContent ?? ''
}

// Every case starts from a clean UI: a failing case never leaves wreckage for the next one
afterEach(() => {
  unmountAll()
})

describe('Opening shows this machine\'s containers right away', () => {
  it('CL-001 launching the app reads once automatically and emits only that one command', async () => {
    const fake = makeFake({ run: () => ({ stdout: twoContainers() }) })
    const m = await mountWsld(fake)
    await m.settle()

    expect(commands(fake)).toEqual(['wslc list -a --format json'])
    expect(m.text()).toContain('zeta')
    expect(m.text()).toContain('alpha')
    m.unmount()
  })

  it('CL-002 a row names only the container and the ports mapped onto this machine', async () => {
    const m = await mountList(twoContainers())
    const line = rowOf(m, 'zeta').textContent ?? ''

    expect(line).toContain('zeta')
    // neither container has a port mapping, so that cell gives a dash
    expect(line).toContain('—')
    // the state is spoken by the leading dot; the row does not repeat it
    expect(line).not.toContain('Running')
    expect(line).not.toContain('Stopped')
    // image, command, networks, created time, ID all stay out of this row
    expect(line).not.toContain('docker.1ms.run/library/busybox:latest')
    expect(line).not.toContain('sleep 3600')
    expect(line).not.toContain('bridge')
    expect(line).not.toContain('2026-10-11')
    expect(line).not.toContain('bbbb22222222')
    m.unmount()
  })

  it('CL-003 running ones sort first, names ordered within a tier', async () => {
    const m = await mountList(twoContainers())
    // alphabetically alpha belongs first; only its stopped state pushes it behind zeta
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])
    m.unmount()
  })

  it('CL-004 no container on the machine: plain words, not an error', async () => {
    const m = await mountList(listEmpty())
    expect(m.text()).toContain('No containers on this machine yet')
    expect(m.text()).toContain('0 containers · 0 running')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })

  it('CL-005 the summary reports the whole machine, unmoved by the search term', async () => {
    const m = await mountList(twoContainers())
    await m.type('Search name / image / ID', 'zet')

    expect(m.text()).toContain('2 containers · 1 running')
    expect(rowNames(m)).toEqual(['zeta'])
    m.unmount()
  })

  it('CL-006 "Last refreshed" is precise to the second; never refreshed reads "Not refreshed yet"', async () => {
    const ok = await mountList(twoContainers())
    expect(ok.text()).toMatch(/Last refreshed \d{2}:\d{2}:\d{2}/)
    ok.unmount()

    const failed = await mountList('', { code: 1, stderr: logsNotFound() })
    expect(failed.text()).toContain('Not refreshed yet')
    failed.unmount()
  })

  it('CL-029 the Ports cell reports the host-side numbers, readable from label metadata even when stopped', async () => {
    const m = await mountList(listPorts())

    expect(rowOf(m, 'rustfs').textContent ?? '').toContain('9000, 9001')
    // openssh-server is stopped; wslc's Ports reports empty and the mapping survives only in label metadata
    expect(rowOf(m, 'openssh-server').textContent ?? '').toContain('22222')
    // the host-side numbers are what reads; container-side numbers and protocol stay out
    expect(rowOf(m, 'rustfs').textContent ?? '').not.toContain('/tcp')
    m.unmount()
  })
})

describe('The list keeps up with this machine by refreshing', () => {
  it('CL-007 pressing refresh emits exactly that one command', async () => {
    const fake = makeFake({ run: () => ({ stdout: twoContainers() }) })
    const m = await mountWsld(fake)
    await m.settle()

    await tap(m, 'containers-refresh')
    expect(commands(fake)).toEqual(['wslc list -a --format json', 'wslc list -a --format json'])
    m.unmount()
  })

  it('CL-008 an unread-last refresh does not stack a second one', async () => {
    const fake = makeFake({ run: () => ({ stdout: twoContainers() }) })
    const m = await mountWsld(fake)
    await m.settle()

    const btn = m.field('containers-refresh')
    expect(btn).not.toBeNull()
    // two clicks in the same tick: the first read has not landed, so the second must be skipped outright
    await act(async () => {
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    await m.settle()

    expect(commands(fake).filter((line) => line.includes('list -a'))).toHaveLength(2)
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])
    m.unmount()
  })
})

describe('Finding a container needs no paging', () => {
  it('CL-009 CL-010 typing filters instantly, never disturbing wslc', async () => {
    const fake = makeFake({ run: () => ({ stdout: twoContainers() }) })
    const m = await mountWsld(fake)
    await m.settle()
    const before = commands(fake).length

    // a middle slice of the ID: no prefix requirement, no case sensitivity
    await m.type('Search name / image / ID', 'BB2')
    expect(rowNames(m)).toEqual(['zeta'])

    await m.type('Search name / image / ID', 'HELLO-WORLD')
    expect(rowNames(m)).toEqual(['alpha'])

    await m.type('Search name / image / ID', 'busybox')
    expect(rowNames(m)).toEqual(['zeta'])

    expect(commands(fake).length).toBe(before)
    m.unmount()
  })

  it('CL-011 when nothing matches, plain words appear', async () => {
    const m = await mountList(twoContainers())
    await m.type('Search name / image / ID', '根本没有这个')

    expect(m.text()).toContain('No matching containers')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })

  it('CL-012 clearing the search term returns everything in the same order', async () => {
    const m = await mountList(twoContainers())
    await m.type('Search name / image / ID', 'zet')
    expect(rowNames(m)).toEqual(['zeta'])

    await m.type('Search name / image / ID', '')
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])
    m.unmount()
  })
})

describe('wslc says things; the UI says plain words', () => {
  it('CL-027 without wslc on this machine the user is told what to do', async () => {
    const fake = makeFake({ wslc: null })
    const m = await mountWsld(fake)
    await m.settle()

    const visible = m.text()
    expect(visible).toContain('wslc is not available on this machine')
    expect(visible).toContain('WSL 3')
    expect(visible).toContain('AIRSHIP_WSLC_PATH')
    // tabs render as usual, no crash, no half-baked error bar, and wslc received no command at all
    expect(m.has('Containers')).toBe(true)
    expect(m.has('Images')).toBe(true)
    expect(commands(fake)).toEqual([])
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })

  it('CL-022 any layout reads out the same rows', async () => {
    const pretty = await mountList(JSON.stringify(rows(twoContainers()), null, 2))
    expect(rowNames(pretty)).toEqual(['zeta', 'alpha'])
    pretty.unmount()

    const array = await mountList(JSON.stringify(rows(twoContainers())))
    expect(rowNames(array)).toEqual(['zeta', 'alpha'])
    array.unmount()

    const one = await mountList(listRunning())
    expect(rowNames(one)).toEqual(['probe1'])
    one.unmount()

    const singleObject = await mountList(JSON.stringify(rows(listExited())[0]))
    expect(rowNames(singleObject)).toEqual(['probe1'])
    singleObject.unmount()
  })

  it('CL-023 an unreadable line says which line it was, about containers', async () => {
    const m = await mountList(`${listRunning().trim()}\n这不是 JSON`)
    const bar = m.container.querySelector('.wsld__bar--error')?.textContent ?? ''

    expect(bar).toContain('line 2')
    expect(bar).toContain('container')
    expect(bar).toContain('这不是 JSON')
    m.unmount()
  })

  it('CL-024 CL-025 the error bar drops the boilerplate and still speaks when stderr is empty', async () => {
    const withStderr = await mountList('', { code: 1, stderr: logsNotFound() })
    const bar = withStderr.container.querySelector('.wsld__bar--error')?.textContent ?? ''
    expect(bar).toContain('找不到容器')
    expect(bar).toContain('WSLC_E_CONTAINER_NOT_FOUND')
    expect(bar).not.toContain('如果此错误是意外错误')
    withStderr.unmount()

    const silent = await mountList('', { code: 1, stderr: '' })
    expect(silent.container.querySelector('.wsld__bar--error')?.textContent).toContain('wslc command failed.')
    silent.unmount()
  })

  it('CL-026 a failed read does not wipe the list already seen', async () => {
    let stdout = twoContainers()
    let code = 0
    const fake = makeFake({
      run: () => ({ code, stdout, stderr: code === 0 ? '' : '引擎没答上话。' })
    })
    const m = await mountWsld(fake)
    await m.settle()
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])

    code = 1
    await tap(m, 'containers-refresh')
    expect(m.text()).toContain('引擎没答上话。')
    expect(rowNames(m)).toEqual(['zeta', 'alpha'])

    code = 0
    await tap(m, 'containers-refresh')
    expect(m.container.querySelector('.wsld__bar--error')).toBeNull()
    m.unmount()
  })
})

describe('Clicking a row is its detail', () => {
  it('CL-013 with no container selected the right side holds only one guiding sentence', async () => {
    const m = await mountList(twoContainers())
    const detail = m.container.querySelector('.wsld__detail')?.textContent ?? ''

    expect(detail).toContain('Select a container on the left to see its details')
    expect(detail).not.toContain('Basic info')
    expect(m.field('detail-start')).toBeNull()
    m.unmount()
  })

  it('CL-014 clicking a row puts up the title, the badge, and the four buttons', async () => {
    const m = await mountList(twoContainers())
    await m.press('zeta')

    const head = m.container.querySelector('.wsld__detail-head')?.textContent ?? ''
    expect(head).toContain('zeta')
    expect(head).toContain('Running')
    for (const name of ['detail-start', 'detail-stop', 'detail-restart', 'detail-remove']) {
      expect(m.field(name), `detail head is missing the "${name}" button`).not.toBeNull()
    }
    m.unmount()
  })

  it('CL-015 switching rows swaps the detail immediately', async () => {
    const m = await mountList(twoContainers())
    await m.press('zeta')
    expect(m.container.querySelector('.wsld__title')?.textContent).toBe('zeta')

    await m.press('alpha')
    expect(m.container.querySelector('.wsld__title')?.textContent).toBe('alpha')
    expect(valueOf(m, 'Image')).toBe('docker.1ms.run/library/hello-world:latest')
    m.unmount()
  })

  it('CL-016 the detail splits into these sections with all six basic fields present', async () => {
    const m = await mountList(twoContainers())
    await m.press('zeta')
    const visible = m.text()

    for (const title of ['Basic info', 'Runtime state', 'Networking', 'Labels']) expect(visible).toContain(title)
    expect(valueOf(m, 'ID')).toBe('bbbb22222222')
    expect(valueOf(m, 'Image')).toBe('docker.1ms.run/library/busybox:latest')
    expect(valueOf(m, 'Command')).toContain('sleep 3600')
    expect(valueOf(m, 'Created')).toContain('2026-10-11')
    expect(valueOf(m, 'Size')).toBe('0B')
    expect(valueOf(m, 'Platform')).toBe('linux / amd64')
    expect(valueOf(m, 'Status detail')).toContain('Up Less than a second')
    m.unmount()
  })

  it('CL-017 fields without values show a dash', async () => {
    const m = await mountList(listRunning())
    await m.press('probe1')

    expect(valueOf(m, 'Ports')).toBe('—')
    expect(valueOf(m, 'Health check')).toBe('—')
    expect(valueOf(m, 'Networks')).toBe('bridge')
    m.unmount()
  })

  it('CL-018 the selected container got deleted elsewhere', async () => {
    let stdout = twoContainers()
    const fake = makeFake({ run: () => ({ stdout }) })
    const m = await mountWsld(fake)
    await m.settle()
    await m.press('alpha')
    expect(m.container.querySelector('.wsld__title')?.textContent).toBe('alpha')

    // another terminal deleted it: this app merely refreshed the list
    stdout = listRunning()
    await tap(m, 'containers-refresh')

    const detail = m.container.querySelector('.wsld__detail')?.textContent ?? ''
    expect(detail).toContain('Container not found; it may have been deleted.')
    expect(rowNames(m)).toEqual(['probe1'])
    m.unmount()
  })

  it('CL-019 CL-020 one label takes two lines; commas and parentheses inside a value do not split rows', async () => {
    const base = rows(listRunning())[0]!
    const m = await mountList(ndjson([{ ...base, Labels: 'com.example.a=1,com.example.b=2' }]))
    await m.press('probe1')

    const groups = m.container.querySelectorAll('.wsld__label')
    expect(groups.length).toBe(2)
    expect(groups[0]?.textContent).toBe('com.example.a1')
    expect(groups[1]?.textContent).toBe('com.example.b2')
    m.unmount()

    const nested = await mountList(listRunning())
    await nested.press('probe1')
    const text = nested.container.querySelector('.wsld__labels')?.textContent ?? ''
    // in the real sample that metadata value carries its own braces and commas
    expect(text).toContain('"InitProcessFlags":0')
    expect(text).toContain('wslcdtest')
    expect(nested.container.querySelectorAll('.wsld__label').length).toBe(2)
    nested.unmount()
  })

  it('CL-021 with no labels at all the section shows a dash', async () => {
    const base = rows(listExited())[0]!
    const m = await mountList(ndjson([{ ...base, Labels: '' }]))
    await m.press('probe1')

    const section = Array.from(m.container.querySelectorAll('[data-slot="card"]')).find(
      (el) => el.querySelector('[data-slot="card-title"]')?.textContent === 'Labels'
    )
    expect(section?.textContent).toBe('Labels—')
    m.unmount()
  })
})

describe('Icon-only buttons all speak', () => {
  it('CL-028 action buttons and tabs are icons; hover hints and accessible names are both there', async () => {
    const m = await mountList(twoContainers())
    // select a row so the four detail-head buttons and two tabs exist
    const first = m.container.querySelector<HTMLElement>('.wsld__row')!
    await act(async () => {
      first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    await m.settle()

    const keys = Array.from(m.container.querySelectorAll<HTMLElement>('.icon-btn'))
    // refresh + one start per row + four detail buttons + two tabs
    expect(keys.length).toBeGreaterThanOrEqual(9)
    for (const btn of keys) {
      const label = btn.getAttribute('aria-label') ?? ''
      expect(label, btn.dataset.test + ' has no accessible name').not.toBe('')
      expect(btn.getAttribute('title'), label + ' lacks a hover hint').toBe(label)
      // icon-only: the button must hold no text of its own
      expect((btn.textContent ?? '').trim(), label + ' still carries text').toBe('')
    }
    expect(m.field('detail-remove')!.classList.contains('icon-btn--danger')).toBe(true)
    expect(m.field('tab-detail')!.classList.contains('icon-btn--on')).toBe(true)
    expect(m.field('tab-logs')!.classList.contains('icon-btn--on')).toBe(false)
    m.unmount()
  })
})
