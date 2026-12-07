// @vitest-environment jsdom
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { mountUi } from '@airship/sdk/testing'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  CheckboxField,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  RadioGroupField,
  SelectField,
  SettingsGroup,
  SettingsItem,
  SettingsMeta,
  Spinner,
  SwitchField,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroupField,
  type SelectOption
} from '../index.ts'

/**
 * Shadow of specs/components.md (CM-001~CM-017). The options below are deliberately app-worded:
 * every assertion that reads text proves the library repeats what it was given and adds nothing.
 */
const OPTIONS: SelectOption[] = [
  { value: 'auto', label: '跟随系统' },
  { value: 'zh', label: '简体中文' },
  { value: 'en', label: 'English' }
]

function Picker({ onPick }: { onPick: (value: string) => void }) {
  const [value, setValue] = useState('auto')
  return (
    <SelectField
      label="Language"
      value={value}
      options={[...OPTIONS, { value: 'fr', label: 'Français', disabled: true }]}
      onChange={(next) => {
        setValue(next)
        onPick(next)
      }}
    />
  )
}

function Modal({ onClosed, handle }: { onClosed: () => void; handle?: string }) {
  const [open, setOpen] = useState(true)
  if (!open) return <p>closed by the app</p>
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          setOpen(false)
          onClosed()
        }
      }}
    >
      <DialogContent overlayTestId={handle}>
        <DialogHeader>
          <DialogTitle>Pick a target</DialogTitle>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  )
}

const optionTexts = (): string[] =>
  Array.from(document.querySelectorAll('[role="option"]')).map((el) => el.textContent?.trim() ?? '')
const dialog = (): Element | null => document.querySelector('[role="dialog"]')
const closeControl = (): Element | null => document.querySelector('[data-slot="dialog-close"]')

describe('components - the CM book', () => {
  it('CM-001 an opened picker lists every option in the app order and wording', async () => {
    const m = await mountUi(<Picker onPick={() => {}} />)
    await m.key('Enter', m.field('Language'))
    expect(optionTexts()).toEqual(['跟随系统', '简体中文', 'English', 'Français'])
    m.unmount()
  })

  it('CM-002 picking an option reports its value and the trigger then reads that option text', async () => {
    const picked: string[] = []
    const m = await mountUi(<Picker onPick={(v) => picked.push(v)} />)
    await m.select('Language', 'zh')
    expect(picked).toEqual(['zh'])
    expect(m.field('Language').textContent?.trim()).toBe('简体中文')
    m.unmount()
  })

  it('CM-003 closing the list with Escape changes nothing', async () => {
    const picked: string[] = []
    const m = await mountUi(<Picker onPick={(v) => picked.push(v)} />)
    const trigger = m.field('Language')
    await m.key('Enter', trigger)
    expect(optionTexts().length).toBe(4)
    await m.key('Escape', (document.activeElement as HTMLElement) ?? trigger)
    expect(optionTexts()).toEqual([])
    expect(trigger.textContent?.trim()).toBe('跟随系统')
    expect(picked).toEqual([])
    m.unmount()
  })

  it('CM-004 a disabled option cannot be picked', async () => {
    const picked: string[] = []
    const m = await mountUi(<Picker onPick={(v) => picked.push(v)} />)
    await m.select('Language', 'fr')
    expect(picked).toEqual([])
    expect(m.field('Language').textContent?.trim()).toBe('跟随系统')
    m.unmount()
  })

  it('CM-005 an open modal takes focus and Escape tells the app it closed', async () => {
    let closed = 0
    const m = await mountUi(<Modal onClosed={() => closed++} />)
    const panel = dialog()
    expect(panel).not.toBeNull()
    expect(panel!.contains(document.activeElement) || document.activeElement === m.container).toBe(true)
    await m.key('Escape', document.activeElement as HTMLElement)
    expect(closed).toBe(1)
    expect(m.text()).toContain('closed by the app')
    m.unmount()
  })

  it('CM-006 the modal close control exists only when the app names it', async () => {
    const bare = await mountUi(<Modal onClosed={() => {}} />)
    expect(closeControl()).toBeNull()
    bare.unmount()

    const named = await mountUi(
      <Dialog open>
        <DialogContent closeLabel="关闭对话框">
          <DialogHeader>
            <DialogTitle>Pick a target</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )
    expect(closeControl()?.textContent).toContain('关闭对话框')
    named.unmount()
  })

  it('CM-017 the layer outside the panel takes the handle the app names it with', async () => {
    let closed = 0
    const named = await mountUi(<Modal onClosed={() => closed++} handle="遮罩" />)
    expect(document.querySelector('[data-test="遮罩"]')).not.toBeNull()
    await named.pressIn('[data-test="遮罩"]')
    expect(closed).toBe(1)
    named.unmount()

    const bare = await mountUi(<Modal onClosed={() => {}} />)
    expect(document.querySelector('[data-slot="dialog-overlay"]')).not.toBeNull()
    expect(document.querySelector('[data-test="遮罩"]')).toBeNull()
    bare.unmount()
  })
})

function CheckRow({ onFlip }: { onFlip: (on: boolean) => void }) {
  const [on, setOn] = useState(false)
  return <CheckboxField label="自动滚动" checked={on} onChange={(next) => { setOn(next); onFlip(next) }} />
}

function SwitchRow({ onFlip }: { onFlip: (on: boolean) => void }) {
  return <SwitchField label="精确裁剪" checked={false} disabled onChange={onFlip} />
}

const SIZES = [
  { value: '100', label: '100×100' },
  { value: '200', label: '200×200' },
  { value: '300', label: '300×300' }
]

function SegStrip({ onPick }: { onPick: (value: string) => void }) {
  const [value, setValue] = useState('200')
  return (
    <ToggleGroupField
      label="网格尺寸"
      value={value}
      options={SIZES}
      onChange={(next) => {
        setValue(next)
        onPick(next)
      }}
    />
  )
}

function RadioRow({ onPick }: { onPick: (value: string) => void }) {
  const [value, setValue] = useState('slow')
  return (
    <RadioGroupField
      label="编码方式"
      value={value}
      options={[
        { value: 'fast', label: '快速' },
        { value: 'slow', label: '慢速' }
      ]}
      onChange={(next) => {
        setValue(next)
        onPick(next)
      }}
    />
  )
}

function Pages() {
  return (
    <Tabs defaultValue="images">
      <TabsList>
        <TabsTrigger value="containers">容器</TabsTrigger>
        <TabsTrigger value="images">镜像</TabsTrigger>
      </TabsList>
      <TabsContent value="containers">一个容器</TabsContent>
      <TabsContent value="images">两个镜像</TabsContent>
    </Tabs>
  )
}

function Fold() {
  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="still">
        <AccordionTrigger>静物</AccordionTrigger>
        <AccordionContent>方块</AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

function Menu({ onPick }: { onPick: (value: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="来源">切换</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem data-value="del" onSelect={() => onPick('del')}>
          删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const menuItems = (): string[] =>
  Array.from(document.querySelectorAll('[role="menuitem"]')).map((el) => el.textContent?.trim() ?? '')
const foldHeading = (): Element | null => document.querySelector('[data-slot="accordion-trigger"]')

describe('components - rows, sets and lists (CM-007~CM-015)', () => {
  it('CM-007 clicking the words of an on/off row flips the control and reports the new state', async () => {
    const flips: boolean[] = []
    const m = await mountUi(<CheckRow onFlip={(on) => flips.push(on)} />)
    expect(m.checked('自动滚动')).toBe(false)
    await m.press('自动滚动')
    expect(m.checked('自动滚动')).toBe(true)
    expect(flips).toEqual([true])
    m.unmount()
  })

  it('CM-008 a disabled row flips for nobody', async () => {
    const flips: boolean[] = []
    const m = await mountUi(<SwitchRow onFlip={(on) => flips.push(on)} />)
    expect(m.disabled('精确裁剪')).toBe(true)
    await m.press('精确裁剪')
    expect(m.checked('精确裁剪')).toBe(false)
    expect(flips).toEqual([])
    m.unmount()
  })

  it('CM-009 a spinner accessible name comes only from the app', async () => {
    const m = await mountUi(<Spinner label="正在处理" />)
    expect(m.field('正在处理')?.getAttribute('role')).toBe('status')
    expect(m.text()).not.toContain('Loading')
    m.unmount()
  })

  it('CM-010 a segmented control lights exactly the key whose value was passed', async () => {
    const m = await mountUi(<SegStrip onPick={() => {}} />)
    expect(m.checked('200×200')).toBe(true)
    expect(m.checked('100×100')).toBe(false)
    expect(m.checked('300×300')).toBe(false)
    m.unmount()
  })

  it('CM-011 clicking another key reports it, clicking the lit key reports nothing', async () => {
    const picked: string[] = []
    const m = await mountUi(<SegStrip onPick={(v) => picked.push(v)} />)
    await m.press('300×300')
    expect(picked).toEqual(['300'])
    expect(m.checked('300×300')).toBe(true)
    expect(m.checked('200×200')).toBe(false)
    await m.press('300×300')
    expect(picked).toEqual(['300'])
    expect(m.checked('300×300')).toBe(true)
    m.unmount()
  })

  it('CM-012 a radio row own text is what its control is named by', async () => {
    const picked: string[] = []
    const m = await mountUi(<RadioRow onPick={(v) => picked.push(v)} />)
    expect(m.field('快速')).not.toBeNull()
    await m.check('快速')
    expect(picked).toEqual(['fast'])
    expect(m.checked('快速')).toBe(true)
    expect(m.checked('慢速')).toBe(false)
    m.unmount()
  })

  it('CM-013 only the chosen tab content is on screen', async () => {
    const m = await mountUi(<Pages />)
    expect(m.has('两个镜像')).toBe(true)
    expect(m.has('一个容器')).toBe(false)
    await m.press('容器')
    expect(m.has('一个容器')).toBe(true)
    expect(m.has('两个镜像')).toBe(false)
    m.unmount()
  })

  it('CM-014 a closed section shows its heading only, and the heading says it is closed', async () => {
    const m = await mountUi(<Fold />)
    expect(m.has('方块')).toBe(false)
    expect(foldHeading()?.getAttribute('aria-expanded')).toBe('false')
    await m.press('静物')
    expect(m.has('方块')).toBe(true)
    expect(foldHeading()?.getAttribute('aria-expanded')).toBe('true')
    m.unmount()
  })

  it('CM-015 a menu lists exactly the items the app passed and closes on a pick', async () => {
    const picked: string[] = []
    const m = await mountUi(<Menu onPick={(v) => picked.push(v)} />)
    await m.press('切换')
    expect(menuItems()).toEqual(['删除'])
    await m.press('删除')
    expect(picked).toEqual(['del'])
    expect(menuItems()).toEqual([])
    m.unmount()
  })

  it('CM-016 a key carries the hook and the hover sentence the app gave that one option', async () => {
    const m = await mountUi(<Hooked />)
    const key = m.field('seg-b')!
    expect(key.getAttribute('title')).toBe('乙档的悬浮句')
    expect(m.field('radio-b')!.getAttribute('title')).toBe('乙档的悬浮句')
    await m.pressIn('[aria-label="带钩的下拉"]')
    const option = m.field('pick-b')
    expect(option?.getAttribute('title')).toBe('乙档的悬浮句')
    await m.key('Escape', option ?? m.container)
    m.unmount()
  })
})

const HOOK = '乙档的悬浮句'
const hooked = (testId: string): SelectOption[] => [
  { value: 'a', label: '甲档' },
  { value: 'b', label: '乙档', testId, title: HOOK }
]

function Hooked() {
  const [pick, setPick] = useState('a')
  const [radio, setRadio] = useState('a')
  const [seg, setSeg] = useState('a')
  return (
    <>
      <SelectField label="带钩的下拉" value={pick} options={hooked('pick-b')} onChange={setPick} />
      <RadioGroupField label="带钩的单选" value={radio} options={hooked('radio-b')} onChange={setRadio} />
      <ToggleGroupField label="带钩的分段" value={seg} options={hooked('seg-b')} onChange={setSeg} />
    </>
  )
}

describe('components - the settings parts (CM-018~CM-020)', () => {
  it('CM-018 a group shows exactly the lines the app passed in the app order and adds no word of its own', async () => {
    const m = await mountUi(<Pane onPick={() => {}} />)
    expect(m.text()).toContain('语言')
    expect(m.text()).toContain('这个窗口说什么话')
    expect(m.text()).toContain('主题')
    // the option text on show is the app's own, and no default word of the library's appears
    expect(m.text()).toContain('跟随系统')
    expect(m.text()).not.toContain('Settings')
    expect(m.text()).not.toContain('General')
    // the line handed no second sentence shows none
    expect(m.field('theme-row')?.textContent?.trim()).toBe('主题')
    m.unmount()
  })

  it('CM-019 the control on a line stays reachable by the name the app gave it', async () => {
    const picks: string[] = []
    const m = await mountUi(<Pane onPick={(v) => picks.push(v)} />)
    expect(m.field('Language')).not.toBeNull()
    await m.select('Language', 'zh')
    expect(picks).toEqual(['zh'])
    // the sentence under the title is not a control: pressing it reports nothing
    await m.press('这个窗口说什么话')
    expect(picks).toEqual(['zh'])
    m.unmount()
  })

  it('CM-020 a read-only line reads exactly the string the app passed', async () => {
    const m = await mountUi(<Pane onPick={() => {}} />)
    expect(m.field('app-version')?.textContent?.trim()).toBe('版本 1.2.3')
    m.unmount()
  })
})

function Pane({ onPick }: { onPick: (value: string) => void }) {
  const [lang, setLang] = useState('auto')
  return (
    <SettingsGroup>
      <SettingsItem title="语言" description="这个窗口说什么话">
        <SelectField
          label="Language"
          value={lang}
          options={OPTIONS}
          onChange={(next) => {
            setLang(next)
            onPick(next)
          }}
        />
      </SettingsItem>
      <SettingsItem title="主题" testId="theme-row" />
      <SettingsMeta testId="app-version">版本 1.2.3</SettingsMeta>
    </SettingsGroup>
  )
}
