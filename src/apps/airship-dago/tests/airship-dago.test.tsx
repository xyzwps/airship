// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { TestAirship } from '@airship/sdk/testing'
import { mountUi, type Mount } from '@airship/sdk/testing'
import { AirshipRoot } from '@airship/sdk'
import { entry } from '../entry'
import { version as pkgVersion } from '../package.json'
import { isToday } from '../time'
import { normalizeImportedTasks } from '../types'
import { loadTasks } from '../storage'
import { handle, type BackendIo } from '../backendStore'
import type { Task } from '../types'

/**
 * The DG booklet (src/apps/airship-dago/specs/airship-dago.md).
 *
 * All of Dago's data lives in the app's own data directory (dagogo.json), written by its bundled backend.
 * The cases wire the **real backend's `handle`** onto TestAirship's volume — what gets tested is the disk
 * logic itself, not a second transcription; the export file cross-reads with the mobile app, and the tray
 * badge plus tooltip go to the runtime — all asserted through TestAirship.
 *
 * The tray icon is drawn renderer-side on a canvas (jsdom has no 2D context; the glyph on it belongs to
 * `just shot`), so it is swapped for a fake image and the assertions land on the `tray.set` arguments the
 * fake runtime receives.
 */

vi.mock('@airship/sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@airship/sdk')>()),
  // Swap only this one: jsdom has no 2D context, the drawn glyph belongs to just shot
  renderTrayIcon: async (text: string): Promise<string> => `data:image/png;base64,FAKE${text}`
}))

const DATA_DIR = '/fake/.airship/data/airship-dago'
const DATA = `${DATA_DIR}/dagogo.json`

/** Wire the backend's disk work onto the fake volume: same vol, the seed/text assertions keep working */
function fakeIo(fake: TestAirship): BackendIo {
  return {
    dataPath: (name) => `${DATA_DIR}/${name}`,
    readText: async (path) => {
      const hit = fake.vol.get(path)
      if (hit === undefined) return null
      return typeof hit === 'string' ? hit : new TextDecoder().decode(hit)
    },
    writeText: async (path, text) => {
      fake.vol.set(path, text)
    },
    copyFile: async (source, target) => {
      const hit = fake.vol.get(source)
      if (hit === undefined) throw new Error(`cannot read ${source}`)
      fake.vol.set(target, hit)
    },
    removeFile: async (path) => {
      fake.vol.delete(path)
    }
  }
}

function shell(files?: Record<string, string>, picks?: Array<string[] | string | null>): TestAirship {
  const fake = new TestAirship({
    id: 'airship-dago',
    files,
    picks,
    backend: (method, payload) => handle(method, payload, fakeIo(fake))
  })
  return fake
}

/** Build an ISO string from a local time: day rollover is judged by the local calendar, not UTC */
function localIso(dayOffset: number, hour: number, minute = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + dayOffset)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

function seedTasks(tasks: Array<Partial<Task>>): string {
  const full = tasks.map((t) => ({
    id: t.id ?? 'x',
    title: t.title ?? '',
    createdAt: t.createdAt ?? localIso(0, 8),
    completedAt: t.completedAt ?? null
  }))
  return `${JSON.stringify({ version: 1, tasks: full }, null, 2)}\n`
}

function storedTasks(fake: TestAirship): Task[] {
  return (JSON.parse(fake.text(DATA)) as { tasks: Task[] }).tasks
}

/**
 * Mounted through the real host with the product's own entry object: Dago takes the title bar over, so a
 * bare `DagogoApp` could not show that no host bar is on screen (DG-031) — and reading `entry` instead of
 * repeating the options keeps the suite and the window on one declaration.
 */
async function mount(fake: TestAirship, confirm?: boolean): Promise<Mount> {
  return mountUi(<AirshipRoot {...entry} id="airship-dago" />, { fake, confirm })
}

/** A section's count: the number next to the section label */
function sectionCount(m: Mount, label: string): number {
  const head = m.byText(label).parentElement?.textContent ?? ''
  return Number(head.replace(/\D/g, ''))
}

/** The check button has only an accessible name, no text — find it by name and click */
async function clickField(m: Mount, name: string): Promise<void> {
  const el = m.field(name)
  if (!el) throw new Error(`no control named "${name}" on the UI`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await m.settle()
}

/** The input with no readable name (editing the encouragement line) is found by selector */
async function typeIn(m: Mount, selector: string, value: string): Promise<void> {
  const el = m.container.querySelector<HTMLInputElement>(selector)
  if (!el) throw new Error(`input not found: ${selector}`)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await m.settle()
}

describe('Local data only answers to its own shape', () => {
  it('DG-001 With no record file yet the read yields an empty list and the UI shows its empty state', async () => {
    const fake = shell()
    expect(await loadTasks(fake.api)).toEqual([])

    const m = await mount(fake)
    expect(m.text()).toContain('Nothing here yet. Write one above and press Enter.')
    m.unmount()
  })

  it('DG-002 A non-list tasks field surfaces the error wording verbatim', async () => {
    const fake = shell({ [DATA]: '{"version":1,"tasks":{"a":1}}' })
    await expect(loadTasks(fake.api)).rejects.toThrow('local data format is invalid')

    const m = await mount(fake)
    expect(m.text()).toContain('Load failed: local data format is invalid')
    // The broken file stays in place, not rewritten
    expect(fake.text(DATA)).toBe('{"version":1,"tasks":{"a":1}}')
    m.unmount()
  })

  it('DG-003 Records that don\'t look like to-dos are dropped, the plausible ones kept', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '买菜', completedAt: null },
        { id: 'b', title: 42 as unknown as string },
        { id: 'd', title: '缺录入时间', createdAt: 1700000000 as unknown as string, completedAt: null },
        { id: 'c', title: '回电话', completedAt: localIso(0, 11) }
      ])
    })
    expect((await loadTasks(fake.api)).map((t) => t.title)).toEqual(['买菜', '回电话'])

    const m = await mount(fake)
    expect(m.text()).toContain('买菜')
    expect(m.text()).not.toContain('undefined')
    m.unmount()
  })
})

describe('The export file cross-reads with the mobile app', () => {
  it('DG-004 The exported file verbatim carries app: 打勾勾 and the four fields', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'a', title: '晨跑' }]) }, [['/fake/desktop/打勾勾.json']])
    const m = await mount(fake)
    await m.press('Data')
    await m.press('Export to file')

    const file = JSON.parse(fake.text('/fake/desktop/打勾勾.json')) as Record<string, unknown>
    expect(Object.keys(file).sort()).toEqual(['app', 'exportedAt', 'tasks', 'version'])
    expect(file.app).toBe('打勾勾')
    expect(file.version).toBe(1)
    expect(typeof file.exportedAt).toBe('string')
    expect((file.tasks as Task[]).map((t) => t.title)).toEqual(['晨跑'])
    expect(m.text()).toContain('Exported: 打勾勾.json')
    m.unmount()
  })

  it('DG-005 No location chosen means nothing is written', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'a', title: '晨跑' }]) }, [null])
    const m = await mount(fake)
    await m.press('Data')
    await m.press('Export to file')

    expect([...fake.vol.keys()].filter((p) => p.endsWith('.json') && !p.startsWith('/fake/.airship'))).toEqual([])
    expect(m.text()).not.toContain('Exported:')
    m.unmount()
  })

  it('DG-006 Both a bare array and {tasks: [...]} are accepted', () => {
    const one = { id: 'a', title: '甲', createdAt: localIso(0, 8), completedAt: null }
    expect(normalizeImportedTasks([one])).toEqual([one])
    expect(normalizeImportedTasks({ version: 1, tasks: [one] })).toEqual([one])
  })

  it('DG-007 Malformed and empty-title entries are skipped; if all are skipped, say nothing is importable', () => {
    const good = { id: 'a', title: '甲', createdAt: localIso(0, 8), completedAt: null }
    expect(
      normalizeImportedTasks([
        good,
        { id: 'b', title: '   ', createdAt: localIso(0, 8), completedAt: null },
        { id: 'c', title: 7 as unknown as string, createdAt: localIso(0, 8), completedAt: null },
        { id: 'e', title: '  带空格  ', createdAt: localIso(0, 8), completedAt: null },
        '不是对象'
      ])
    ).toEqual([good, { ...good, id: 'e', title: '带空格' }])
    expect(() => normalizeImportedTasks([{ id: 'z', title: '', createdAt: 'x', completedAt: null }])).toThrow(
      'no importable to-dos in the file'
    )
    expect(() => normalizeImportedTasks([])).toThrow('no importable to-dos in the file')
  })

  it('DG-008 Not Dago JSON? Say clearly that it isn\'t', () => {
    expect(() => normalizeImportedTasks({ something: 1 })).toThrow('this file is not Dago JSON data')
    expect(() => normalizeImportedTasks('一句中文')).toThrow('this file is not Dago JSON data')
    expect(() => normalizeImportedTasks(null)).toThrow('this file is not Dago JSON data')
  })

  it('DG-009 Missing or clashing ids are re-stamped; not one record is lost', () => {
    const base = { title: '甲', createdAt: localIso(0, 8), completedAt: null }
    const out = normalizeImportedTasks([
      { ...base, id: 'same' },
      { ...base, id: 'same' },
      { ...base, id: '' },
      { ...base, id: 'other' }
    ])
    expect(out.length).toBe(4)
    expect(new Set(out.map((t) => t.id)).size).toBe(4)
    expect(out.every((t) => t.id.length > 0)).toBe(true)
  })

  it('DG-010 Import appends, and freshly imported records come first', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'old', title: '原有的一条', createdAt: localIso(-1, 9) }]) }, [
      ['/fake/desktop/手机导出的.json']
    ])
    fake.seed(
      '/fake/desktop/手机导出的.json',
      JSON.stringify({
        app: '打勾勾',
        version: 1,
        exportedAt: localIso(0, 9),
        tasks: [
          { id: 'new1', title: '从手机来的', createdAt: localIso(-2, 9), completedAt: null },
          { id: 'new2', title: '另一条手机来的', createdAt: localIso(-2, 10), completedAt: localIso(-2, 11) }
        ]
      })
    )
    const m = await mount(fake)
    await m.press('Data')
    await m.press('Import from file')

    expect(storedTasks(fake).map((t) => t.title)).toEqual(['从手机来的', '另一条手机来的', '原有的一条'])
    expect(m.text()).toContain('Imported 2 tasks')
    m.unmount()
  })
})

describe('Today counts as today', () => {
  it('DG-011 Checking writes a completion time; unchecking erases it without history', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'a', title: '晨跑' }]) })
    const m = await mount(fake)
    await clickField(m, 'Check off 晨跑')

    expect(storedTasks(fake)[0]!.completedAt).not.toBeNull()
    expect(sectionCount(m, 'Done')).toBe(1)

    await clickField(m, 'Uncheck 晨跑')
    expect(storedTasks(fake)[0]!.completedAt).toBeNull()
    expect(m.has('Done')).toBe(false)
    expect(sectionCount(m, 'To do')).toBe(1)
    m.unmount()
  })

  it('DG-012 The header counts only today\'s check-offs over the total record count', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '今天的', createdAt: localIso(-3, 8), completedAt: localIso(0, 9) },
        { id: 'b', title: '昨天的', createdAt: localIso(-3, 8), completedAt: localIso(-1, 22) },
        { id: 'c', title: '还没做', createdAt: localIso(-3, 8), completedAt: null }
      ])
    })
    const m = await mount(fake)
    expect(m.text()).toContain('Today 1 / 3')
    // Unrelated to creation dates: all three were noted three days ago
    expect(sectionCount(m, 'Done')).toBe(2)
    m.unmount()
  })

  it('DG-013 Past midnight starts a new day; last night\'s late check-off doesn\'t count today', async () => {
    expect(isToday(localIso(0, 0, 5))).toBe(true)
    expect(isToday(localIso(0, 23, 55))).toBe(true)
    expect(isToday(localIso(-1, 23, 55))).toBe(false)
    expect(isToday(localIso(1, 0, 5))).toBe(false)

    const fake = shell({
      [DATA]: seedTasks([{ id: 'a', title: '深夜收的尾', createdAt: localIso(-1, 22), completedAt: localIso(-1, 23, 50) }])
    })
    const m = await mount(fake)
    expect(m.text()).toContain('Today 0 / 1')
    expect(sectionCount(m, 'Done')).toBe(1)
    m.unmount()
  })

  it('DG-014 Each row reads its created and completed times; today\'s entries show only the clock', async () => {
    const fake = shell({
      [DATA]: seedTasks([{ id: 'a', title: '交水电费', createdAt: localIso(-2, 8, 5), completedAt: localIso(0, 9, 6) }])
    })
    const m = await mount(fake)
    expect(m.text()).toMatch(/[A-Z][a-z]{2} \d+ 08:05 added/)
    expect(m.text()).toContain('· 09:06 done')
    m.unmount()
  })
})

describe('By default the UI only talks about today', () => {
  it('DG-015 Typing one item and Enter puts it on the list, and the UI reads it back', async () => {
    const fake = shell()
    const m = await mount(fake)
    await m.type('Note a to-do here, press Enter to add', '给妈妈回电话')
    await m.key('Enter')

    expect(m.text()).toContain('给妈妈回电话')
    expect(sectionCount(m, 'To do')).toBe(1)
    expect(storedTasks(fake).map((t) => t.title)).toEqual(['给妈妈回电话'])
    m.unmount()
  })

  it('DG-016 To-do and Done each carry a count; an empty section doesn\'t appear', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '要做的一件', completedAt: null },
        { id: 'b', title: '做成的一件', completedAt: localIso(0, 9) },
        { id: 'c', title: '另要做的一件', completedAt: null }
      ])
    })
    const m = await mount(fake)
    expect(sectionCount(m, 'To do')).toBe(2)
    expect(sectionCount(m, 'Done')).toBe(1)
    m.unmount()

    const onlyOne = shell({ [DATA]: seedTasks([{ id: 'a', title: '独一件', completedAt: null }]) })
    const m2 = await mount(onlyOne)
    expect(m2.has('Done')).toBe(false)
    m2.unmount()
  })

  it('DG-017 The encouragement line opens to editing; the change lands in settings', async () => {
    const fake = shell()
    const m = await mount(fake)
    expect(m.text()).toContain('One thing at a time, no rush.')

    await m.press('One thing at a time, no rush.')
    await typeIn(m, '.dagogo__enc-input', '先做最难的那件')
    await m.press('Save')

    expect(m.text()).toContain('先做最难的那件')
    expect(fake.settingsStore['prefs']).toEqual({ encouragement: '先做最难的那件', background: null })
    m.unmount()
  })

  it('DG-018 Deletion asks first, quoting the title verbatim; declining changes nothing', async () => {
    const data = seedTasks([{ id: 'a', title: '买菜', completedAt: null }])

    const refused = await mount(shell({ [DATA]: data }), false)
    await refused.press('Delete')
    expect(refused.text()).toContain('买菜')
    expect(storedTasks(refused.fake!).length).toBe(1)
    refused.unmount()

    let asked = ''
    const spy = vi.spyOn(window, 'confirm').mockImplementation((message?: string) => {
      asked = message ?? ''
      return true
    })
    const confirmed = await mount(shell({ [DATA]: data }))
    await confirmed.press('Delete')
    spy.mockRestore()

    expect(asked).toBe('Delete "买菜"? The created and completed times go with it.')
    expect(confirmed.has('买菜')).toBe(false)
    expect(storedTasks(confirmed.fake!)).toEqual([])
    confirmed.unmount()
  })

  it('DG-019 With nothing typed, the Add button can\'t be pressed', async () => {
    const fake = shell()
    const m = await mount(fake)
    expect(m.byText('Add').disabled).toBe(true)

    await m.type('Note a to-do here, press Enter to add', '   ')
    expect(m.byText('Add').disabled).toBe(true)

    await m.type('Note a to-do here, press Enter to add', '一件要做的事')
    expect(m.byText('Add').disabled).toBe(false)
    await m.press('Add')
    expect(m.text()).toContain('一件要做的事')
    expect(sectionCount(m, 'To do')).toBe(1)
    expect((m.container.querySelector('.dagogo__add-input') as HTMLInputElement).value).toBe('')
    m.unmount()
  })
})

describe('The tray carries today\'s number', () => {
  it('DG-020 The tray tooltip reads out today\'s check-offs and the total', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '勾掉的', completedAt: localIso(0, 9) },
        { id: 'b', title: '没勾的', completedAt: null }
      ])
    })
    const m = await mount(fake)
    expect(fake.trayState?.tooltip).toBe('Dago · 1 checked off today, 2 total')
    expect(fake.trayState?.iconDataUrl).toBe('data:image/png;base64,FAKE1')
    expect(fake.trayState?.focusOnClick).toBe(true)
    m.unmount()
  })

  it('DG-021 One more check-off and the tray number ticks up with it', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '第一件', completedAt: localIso(0, 9) },
        { id: 'b', title: '第二件', completedAt: null }
      ])
    })
    const m = await mount(fake)
    expect(fake.trayState?.tooltip).toContain('1 checked off today')
    await clickField(m, 'Check off 第二件')
    expect(fake.trayState?.tooltip).toBe('Dago · 2 checked off today, 2 total')
    m.unmount()
  })

  it('DG-022 Closing Dago\'s window tears the tray entry down with it', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'a', title: '一件', completedAt: null }]) })
    const m = await mount(fake)
    expect(fake.trayState).not.toBeNull()
    m.unmount()
    expect(fake.trayState).toBeNull()
  })
})

describe('The interface speaks Simplified Chinese when asked', () => {
  it('DG-023 switching to 简体中文 turns the whole first screen Chinese', async () => {
    const fake = shell()
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.text()).toContain('添加')
    expect(m.text()).toContain('数据')
    expect(m.text()).toContain('还没有待办。在上面写一条，按回车。')
    expect(document.documentElement.lang).toBe('zh-CN')
    m.unmount()
  })

  it('DG-024 a notice already on screen re-paints in Chinese after the switch', async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'old', title: '原有的一条', createdAt: localIso(-1, 9) }]) }, [
      ['/fake/desktop/手机导出的.json']
    ])
    fake.seed(
      '/fake/desktop/手机导出的.json',
      JSON.stringify({
        app: '打勾勾',
        version: 1,
        exportedAt: localIso(0, 9),
        tasks: [
          { id: 'new1', title: '从手机来的', createdAt: localIso(-2, 9), completedAt: null },
          { id: 'new2', title: '另一条手机来的', createdAt: localIso(-2, 10), completedAt: localIso(-2, 11) }
        ]
      })
    )
    const m = await mount(fake)
    await m.press('Data')
    await m.press('Import from file')
    expect(m.text()).toContain('Imported 2 tasks')

    await m.press('Settings')
    await m.select('Language', 'zh')
    expect(m.text()).toContain('导入了 2 条待办')
    m.unmount()
  })

  it('DG-025 the date line and the row stamps follow the language', async () => {
    const fake = shell({
      [DATA]: seedTasks([{ id: 'a', title: '交水电费', createdAt: localIso(-2, 8, 5), completedAt: localIso(0, 9, 6) }])
    })
    const m = await mount(fake)
    expect(m.container.querySelector('.dagogo__date')?.textContent).toMatch(/^[A-Z][a-z]{2} \d+ · [A-Z][a-z]{2}$/)

    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.container.querySelector('.dagogo__date')?.textContent).toMatch(/^\d+月\d+日 · 周/)
    expect(m.text()).toMatch(/\d+月\d+日 08:05 添加/)
    expect(m.text()).toContain('· 09:06 完成')
    m.unmount()
  })

  it('DG-026 the language choice is remembered by this app alone', async () => {
    const fake = shell()
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    const again = shell()
    again.settingsStore['lang'] = 'zh'
    const m2 = await mount(again)
    expect(m2.text()).toContain('今日 0 / 0')
    expect(m2.text()).toContain('还没有待办。在上面写一条，按回车。')
    m2.unmount()
  })

  it('DG-027 the tray tooltip follows the language', async () => {
    const fake = shell({
      [DATA]: seedTasks([
        { id: 'a', title: '勾掉的', completedAt: localIso(0, 9) },
        { id: 'b', title: '没勾的', completedAt: null }
      ])
    })
    const m = await mount(fake)
    expect(fake.trayState?.tooltip).toBe('Dago · 1 checked off today, 2 total')

    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.settle()
    expect(fake.trayState?.tooltip).toBe('Dago · 今天已勾 1 项，共 2 项')
    m.unmount()
  })

  it('DG-028 "Settings" opens the view with its language, theme and version lines', async () => {
    const fake = shell()
    const m = await mount(fake)
    await m.press('Settings')
    expect(m.field('Language')).not.toBeNull()
    expect(m.field('Theme')).not.toBeNull()
    expect(m.text()).toContain('Language')
    expect(m.text()).toContain('Theme')
    expect(m.text()).toContain(`Version ${pkgVersion}`)
    await m.press('Back')
    expect(m.field('Theme')).toBeNull()

    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.settle()
    expect(m.text()).toContain('语言')
    expect(m.text()).toContain('主题')
    expect(m.text()).toContain(`版本 ${pkgVersion}`)
    expect(m.field('主题')).not.toBeNull()
    m.unmount()
  })

  it("DG-029 the version line reads this app's own version, nothing else", async () => {
    const fake = shell({ [DATA]: seedTasks([{ id: 'a', title: '一件' }]) })
    const m = await mount(fake)
    expect(m.text()).not.toContain(pkgVersion)

    await m.press('Settings')
    expect(m.text()).toContain(`Version ${pkgVersion}`)
    expect(m.text().split(pkgVersion).length - 1).toBe(1)
    m.unmount()
  })

  it('DG-030 choosing Dark there leaves the document dark and survives relaunch', async () => {
    const fake = shell()
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Theme', 'dark')
    await m.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(m.container.querySelector('.dagogo')?.getAttribute('data-mode')).toBe('dark')
    expect((fake.settingsStore['theme'] as { mode: string }).mode).toBe('dark')
    m.unmount()

    const again = shell()
    again.settingsStore['theme'] = { mode: 'dark' }
    const m2 = await mount(again)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(m2.container.querySelector('.dagogo')?.getAttribute('data-mode')).toBe('dark')
    m2.unmount()
  })
})

describe('The title bar is Dago\'s own strip', () => {
  it('DG-031 the strip reads this app\'s name and its keys answer to the window', async () => {
    const fake = shell()
    const m = await mount(fake)
    // the whole strip belongs to this app, so the host one is never mounted (SH-037)
    expect(m.container.querySelector('.titlebar')).toBeNull()
    const bar = m.container.querySelector('.dagogo__bar')
    expect(bar, 'Dago draws its own title bar').not.toBeNull()
    expect(bar!.textContent).toContain('Dago')
    expect(bar!.querySelector('.dagogo__glyph')).not.toBeNull()

    // the two keys are pure icons: the harness presses them by the name a screen reader reads
    await m.pressIn('[aria-label="Minimize"]')
    await m.pressIn('[aria-label="Close"]')
    await m.settle()
    expect(fake.windowCalls).toEqual(['minimize', 'close'])
    m.unmount()
  })
})
