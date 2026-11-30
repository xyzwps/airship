import { useEffect, useState, type JSX } from 'react'

/**
 * The shared bilingual mechanism: every app speaks Simplified Chinese and English.
 *
 * Each app keeps its own words (two dictionaries passed in by the app), and this module owns only the
 * machinery: picking the language (system detection with an in-app override), remembering the choice in
 * **this app's own settings** (key `lang`; the choice `auto` is stored by deleting the key), swapping
 * every mounted component at once, and landing `zh-CN` / `en` on `<html lang>`.
 *
 * Like the theme, the choice is per app: one app one window one settings file, and no app drags its
 * neighbours' language along.
 *
 * One document may hold several useLang / useDict instances; one change updates them all through a
 * module-level subscriber table (there is no cross-window synchronization). Lookup falls back
 * en -> the key itself, so a missing word reads as a key, never as a blank or a crash.
 */

export type Lang = 'zh' | 'en'
export type LangMode = 'auto' | Lang

/** The settings key this app's language mode lives under; 'auto' means "no stored entry" */
export const LANG_SETTINGS_KEY = 'lang'

/** The three modes. The switcher lists them in this order. */
export const LANG_MODES: LangMode[] = ['auto', 'zh', 'en']

/** User-visible copy of the switcher itself, keyed by the resolved language; the specs pin these words verbatim */
export const LANG_MODE_LABEL: Record<Lang, Record<LangMode, string>> = {
  zh: { auto: '跟随系统', zh: '简体中文', en: 'English' },
  en: { auto: 'Follow system', zh: '简体中文', en: 'English' }
}

/** The switcher's own accessible name in each language */
export const LANG_LABEL: Record<Lang, string> = { zh: '语言', en: 'Language' }

const ZH_TAGS = new Set(['zh', 'zh-hans', 'zh-cn', 'zh-sg'])

/** locale tag -> language profile; only the zh or en families speak, anything else is null */
export function langFromLocale(tag: string): Lang | null {
  const t = String(tag || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
  if (!t) return null
  if (ZH_TAGS.has(t) || t.startsWith('zh-hans-') || t.startsWith('zh-cn-') || t.startsWith('zh-sg-')) return 'zh'
  if (t === 'en' || t.startsWith('en-')) return 'en'
  return null
}

/** list of locale tags -> language profile; when none matches, default to en */
export function pickLang(tags: string[] | string): Lang {
  const list = Array.isArray(tags) ? tags : [tags]
  for (const tag of list) {
    const hit = langFromLocale(tag)
    if (hit) return hit
  }
  return 'en'
}

/** what the machine asks for right now */
export function systemLang(): Lang {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const list = nav ? (nav.languages && nav.languages.length ? Array.from(nav.languages) : nav.language ? [nav.language] : []) : []
  return pickLang(list)
}

/** An app's words: one record per language, both keyed by the same handles */
export type Dict = Record<Lang, Record<string, string>>

function interpolate(text: string, vars: Record<string, unknown>): string {
  return String(text).replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
  )
}

/** lookup: missing in this language -> fall back to en -> still missing, read the key itself */
export function t(lang: Lang, dict: Dict, key: string, vars: Record<string, unknown> = {}): string {
  const text = dict[lang][key] ?? dict.en[key] ?? key
  return interpolate(text, vars)
}

/** lookup with a count: try key.one / key.other first, then the bare key; count is injected automatically */
export function tn(lang: Lang, dict: Dict, key: string, count: number, vars: Record<string, unknown> = {}): string {
  const suffix = count === 1 ? '.one' : '.other'
  const text = dict[lang][key + suffix] ?? dict[lang][key] ?? dict.en[key + suffix] ?? dict.en[key] ?? key
  return interpolate(text, { ...vars, count })
}

/* ---------------- the document-level store (same shape as theme.ts) ---------------- */

interface Snapshot {
  mode: LangMode
  lang: Lang
}

const subscribers = new Set<(s: Snapshot) => void>()
let latest: Snapshot | null = null

function resolve(mode: LangMode): Lang {
  return mode === 'auto' ? systemLang() : mode
}

function apply(s: Snapshot): void {
  document.documentElement.lang = s.lang === 'zh' ? 'zh-CN' : 'en'
}

function publish(s: Snapshot): void {
  latest = s
  apply(s)
  for (const fn of [...subscribers]) fn(s)
}

/** Change this app's language mode, effective at once; the choice is stored in this app's settings,
 * and 'auto' is stored by deleting the entry (a fresh launch follows the system again) */
function setMode(mode: LangMode): void {
  publish({ mode, lang: resolve(mode) })
  void window.airship.settings
    .set(LANG_SETTINGS_KEY, mode === 'auto' ? undefined : mode)
    .catch(() => undefined)
}

/** When the system language changes, the auto mode has to re-resolve. One listener for the whole document */
let listenerWired = false
function wireLanguageChange(): void {
  if (listenerWired || typeof window === 'undefined') return
  listenerWired = true
  window.addEventListener('languagechange', () => {
    if (!latest || latest.mode === 'auto') publish({ mode: 'auto', lang: systemLang() })
  })
}

/** First-frame fallback: paint by the system language before the settings read answers */
function initial(): Snapshot {
  return { mode: 'auto', lang: systemLang() }
}

export function useLang(): { mode: LangMode; lang: Lang; setMode: (mode: LangMode) => void } {
  const [snap, setSnap] = useState<Snapshot>(initial)

  useEffect(() => {
    let alive = true
    const sync = (s: Snapshot): void => {
      if (alive) setSnap(s)
    }
    subscribers.add(sync)
    wireLanguageChange()
    void window.airship.settings
      .get<string>(LANG_SETTINGS_KEY, 'auto')
      .then((stored) => {
        if (!alive) return
        const mode: LangMode = stored === 'zh' || stored === 'en' ? stored : 'auto'
        const s: Snapshot = { mode, lang: resolve(mode) }
        latest = s
        setSnap(s)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      subscribers.delete(sync)
    }
  }, [])

  useEffect(() => apply(snap), [snap])

  return { mode: snap.mode, lang: snap.lang, setMode }
}

/** useLang bound to one app's dictionaries: the everyday entry point in app components */
export function useDict(dict: Dict): {
  lang: Lang
  mode: LangMode
  setMode: (mode: LangMode) => void
  t: (key: string, vars?: Record<string, unknown>) => string
  tn: (key: string, count: number, vars?: Record<string, unknown>) => string
} {
  const { lang, mode, setMode } = useLang()
  return {
    lang,
    mode,
    setMode,
    t: (key, vars) => t(lang, dict, key, vars),
    tn: (key, count, vars) => tn(lang, dict, key, count, vars)
  }
}

/** The switcher: three modes, labeled by the language currently spoken; lands as <select class="select"> */
export function LangSelect({ className = 'select' }: { className?: string } = {}): JSX.Element {
  const { mode, lang, setMode } = useLang()
  return (
    <select
      className={className}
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
