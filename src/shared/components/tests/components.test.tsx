// @vitest-environment jsdom
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { mountUi } from '@airship/sdk/testing'
import { Dialog, DialogContent, DialogHeader, DialogTitle, SelectField, type SelectOption } from '../index.ts'

/**
 * Shadow of specs/components.md (CM-001~CM-006). The options below are deliberately app-worded:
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

function Modal({ onClosed }: { onClosed: () => void }) {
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
      <DialogContent>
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
})
