// @vitest-environment jsdom
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { TestAirship } from '@airship/sdk/testing'
import { mountUi } from '@airship/sdk/testing'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  pickLang,
  t as lookup,
  tn as lookupCount,
  useDict,
  useLang,
  type Dict,
  type LangMode
} from '@airship/sdk'

/**
 * LA-001 ~ LA-009: the shared bilingual machinery (src/sdk/ui/lang.tsx) and the shared vocabularies
 * it ships (the theme mode names live in src/sdk/ui/theme.ts).
 *
 * The dictionaries here are fixture data: this suite pins the machinery, each app's own wording
 * is pinned in that app's book. The switcher below is the same fixture every app draws for itself:
 * the SDK ships the vocabulary, the widget belongs to the app.
 */

const DICT: Dict = {
  zh: {
    greet: '你好',
    'items.one': '{count} 项',
    'items.other': '{count} 项',
    shared: '中英都有'
  },
  en: {
    greet: 'Hello',
    'items.one': '{count} item',
    'items.other': '{count} items',
    shared: 'present in both',
    enOnly: 'only english has it'
  }
}

function Probe({ tag }: { tag: string }) {
  const { t, lang } = useDict(DICT)
  return (
    <div>
      probe-{tag}:{t('greet')}:{lang}
    </div>
  )
}

/** The app-drawn switcher the book assumes: the three modes from the SDK vocabulary */
function Switcher() {
  const { mode, lang, setMode } = useLang()
  return (
    <select
      className="select"
      aria-label={LANG_LABEL[lang]}
      title={LANG_LABEL[lang]}
      value={mode}
      onChange={(e) => setMode(e.target.value as LangMode)}
    >
      {LANG_MODES.map((m) => (
        <option key={m} value={m}>
          {LANG_MODE_LABEL[lang][m]}
        </option>
      ))}
    </select>
  )
}

/** Replace navigator with own properties: mountUi's clipboard install spreads what is there now, so these survive it */
function setSystemLangs(tags: string[]): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { ...(globalThis.navigator as object), languages: tags, language: tags[0] ?? 'en' }
  })
}

async function mountProbe(id = 'lang-probe', tags = ['en-US']) {
  setSystemLangs(tags)
  const fake = new TestAirship({ id })
  const m = await mountUi(
    <>
      <Probe tag="A" />
      <Probe tag="B" />
      <Switcher />
    </>,
    { fake }
  )
  return { m, fake }
}

describe('the interface language follows the system until the app says otherwise', () => {
  it('LA-001 a fresh launch picks its language from the system locale list', async () => {
    const zh = await mountProbe('lang-zh-system', ['zh-CN', 'en-US'])
    expect(zh.m.text()).toContain('probe-A:你好:zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    zh.m.unmount()

    const ja = await mountProbe('lang-ja-system', ['ja-JP'])
    expect(ja.m.text()).toContain('probe-A:Hello:en')
    expect(document.documentElement.lang).toBe('en')
    ja.m.unmount()
  })

  it('LA-002 the switcher offers three modes and labels itself in the language it is in', async () => {
    const { m } = await mountProbe('lang-switch-labels', ['ja-JP'])
    const select = m.field('Language')
    expect(select, 'the switcher keeps an accessible name in English').not.toBeNull()
    expect(Array.from(select!.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'Follow system',
      '简体中文',
      'English'
    ])
    m.unmount()

    const zh = await mountProbe('lang-switch-labels-zh', ['zh-CN'])
    expect(zh.m.field('语言'), 'the switcher keeps an accessible name in Chinese').not.toBeNull()
    expect(Array.from(zh.m.field('语言')!.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      '跟随系统',
      '简体中文',
      'English'
    ])
    zh.m.unmount()
  })

  it('LA-003 choosing a language flips every dictionary-backed sentence at once', async () => {
    const { m, fake } = await mountProbe('lang-choose-zh', ['ja-JP'])
    expect(m.text()).toContain('probe-A:Hello:en')
    await m.select('Language', 'zh')
    expect(m.text()).toContain('probe-A:你好:zh')
    expect(m.text()).toContain('probe-B:你好:zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()
  })

  it('LA-004 choosing 跟随系统 again deletes the stored entry', async () => {
    const { m, fake } = await mountProbe('lang-back-to-auto', ['ja-JP'])
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    await m.select('语言', 'auto')
    expect('lang' in fake.settingsStore, 'auto is stored by removing the entry').toBe(false)
    expect(m.text()).toContain('probe-A:Hello:en')
    m.unmount()
  })
})

describe('the choice survives a restart, and words never go blank', () => {
  it('LA-005 a restart opens in the stored language without a click', async () => {
    setSystemLangs(['ja-JP'])
    const fake = new TestAirship({ id: 'lang-restart' })
    fake.settingsStore['lang'] = 'zh'
    const m = await mountUi(
      <>
        <Probe tag="A" />
        <Switcher />
      </>,
      { fake }
    )
    expect(m.text()).toContain('probe-A:你好:zh')
    const select = m.field('语言') as HTMLSelectElement
    expect(select.value).toBe('zh')
    m.unmount()
  })

  it('LA-006 while on 跟随系统, a system language change flips the interface live', async () => {
    const { m } = await mountProbe('lang-live', ['ja-JP'])
    expect(m.text()).toContain('probe-A:Hello:en')
    setSystemLangs(['zh-CN'])
    await act(async () => {
      window.dispatchEvent(new Event('languagechange'))
    })
    await m.settle()
    expect(m.text()).toContain('probe-A:你好:zh')
    m.unmount()
  })

  it('LA-007 a missing word falls back to English, and a fully missing key reads as itself', () => {
    expect(lookup('zh', DICT, 'enOnly')).toBe('only english has it')
    expect(lookup('zh', DICT, 'nowhere.toBe.found')).toBe('nowhere.toBe.found')
    expect(lookupCount('en', DICT, 'items', 1)).toBe('1 item')
    expect(lookupCount('en', DICT, 'items', 3)).toBe('3 items')
    expect(pickLang(['ja-JP', 'zh-Hans-SG'])).toBe('zh')
    // traditional never speaks: the apps ship Simplified Chinese and English only
    expect(pickLang(['zh-TW', 'ja-JP'])).toBe('en')
    expect(pickLang(['ja-JP'])).toBe('en')
  })

  it('LA-008 the document language attribute follows the resolved language', async () => {
    const { m } = await mountProbe('lang-html-attr', ['ja-JP'])
    expect(document.documentElement.lang).toBe('en')
    await m.select('Language', 'zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    await m.select('语言', 'en')
    expect(document.documentElement.lang).toBe('en')
    m.unmount()
  })
})

describe("the theme vocabulary is the SDK's, one tier per language", () => {
  it('LA-009 the three theme mode names read in the language the interface speaks', () => {
    expect(THEME_ORDER.map((m) => THEME_LABEL.en[m])).toEqual(['Follow system', 'Dark', 'Light'])
    expect(THEME_ORDER.map((m) => THEME_LABEL.zh[m])).toEqual(['跟随系统', '深色', '浅色'])
  })
})
