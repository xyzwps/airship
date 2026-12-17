import { StrictMode, Suspense, createContext, useContext, useEffect, useState, type ComponentType, type JSX, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

export interface AppMeta {
  name: string
  description?: string
  flush?: boolean
  /** Frameless window; AppShell draws the title bar and window controls. */
  frameless?: boolean
  defaultWidth?: number
  defaultHeight?: number
  platforms?: ('windows' | 'macos' | 'linux')[]
}

export interface AppPaths {
  data: string
  cache: string
  root: string
  platform: string
  runtimeVersion: string
}

export interface OpenFilesOptions {
  title?: string
  filters?: { name: string; extensions: string[] }[]
  multiple?: boolean
}

export interface SaveFileOptions {
  title?: string
  defaultPath?: string
  filters?: { name: string; extensions: string[] }[]
}

export type ShellEvent =
  | { kind: 'backend:event'; method: string; payload?: unknown }
  | { kind: 'backend:exited' }
  | { kind: 'window:maximized'; value: boolean }

export type ShellEventListener = (event: ShellEvent) => void

export interface AirshipBridge {
  paths(): Promise<AppPaths>
  settings: {
    get<T>(key: string, fallback: T): Promise<T>
    set<T>(key: string, value: T): Promise<void>
    dump(): Promise<Record<string, unknown>>
  }
  dialog: {
    openFiles(options?: OpenFilesOptions): Promise<string[] | null>
    openDirectory(options?: { title?: string }): Promise<string | null>
    saveFile(options?: SaveFileOptions): Promise<string | null>
  }
  files: {
    pathFor(file: File): string
  }
  backend: {
    invoke<T>(method: string, payload?: unknown): Promise<T>
  }
  window: {
    setTitle(title: string | null): Promise<void>
    minimize(): Promise<void>
    toggleMaximize(): Promise<void>
    close(): Promise<void>
    isMaximized(): Promise<boolean>
  }
  on(listener: ShellEventListener): () => void
}

export type AppApi = AirshipBridge & { id: string }

declare global {
  interface Window {
    airship: AirshipBridge
  }
}

function createApi(): AppApi {
  const bridge = window.airship
  if (!bridge) throw new Error('window.airship is missing: the preload script did not load')
  return { id: document.title, ...bridge }
}

export interface AirshipAppOptions {
  meta: AppMeta
  component: ComponentType<{ api: AppApi }>
  id?: string
}

export function createAirshipApp(options: AirshipAppOptions): void {
  const container = document.getElementById('root')
  if (!container) throw new Error('#root is missing')
  createRoot(container).render(
    <StrictMode>
      <AirshipRoot {...options} />
    </StrictMode>
  )
}

export interface AppWindowInfo {
  meta: AppMeta
  docTitle: string | null
  titlebarSlot: HTMLDivElement | null
}

const AppWindowContext = createContext<AppWindowInfo>({ meta: { name: '' }, docTitle: null, titlebarSlot: null })

export function useAppWindow(): AppWindowInfo {
  return useContext(AppWindowContext)
}

export function AirshipRoot({ meta, component: Component, id }: AirshipAppOptions): JSX.Element {
  useTheme()
  const [docTitle, setDocTitle] = useState<string | null>(null)
  const [titlebarSlot, setTitlebarSlot] = useState<HTMLDivElement | null>(null)
  const [api] = useState<AppApi>(() => {
    const base: AppApi = { ...createApi(), id: id ?? meta.name }
    return {
      ...base,
      window: {
        ...base.window,
        setTitle: async (title: string | null) => {
          const text = typeof title === 'string' && title.trim() ? title.trim() : null
          setDocTitle(text)
          await base.window.setTitle(title)
        }
      }
    }
  })
  return (
    <AppWindowContext.Provider value={{ meta, docTitle, titlebarSlot }}>
      <div className={`app-window${meta.frameless === true ? ' app-window--frameless' : ''}`}>
        {meta.frameless === true && <div className="app-window__titlebar" ref={setTitlebarSlot} />}
        <div className={`app-window__body${meta.flush === true ? ' app-window__body--flush' : ''}`}>
          <Suspense
            fallback={
              <div className="placeholder">
                <div className="spinner" />
              </div>
            }
          >
            <Component api={api} />
          </Suspense>
        </div>
      </div>
    </AppWindowContext.Provider>
  )
}

/* ---------------- theme: per-app mode, system follow, persisted in app settings ---------------- */

export type ThemeMode = 'system' | 'dark' | 'light'
export interface ThemeSnapshot {
  mode: ThemeMode
  resolved: 'light' | 'dark'
}

export const THEME_ORDER: ThemeMode[] = ['system', 'dark', 'light']

export const THEME_LABEL: Record<Lang, Record<ThemeMode, string>> = {
  zh: { system: '跟随系统', dark: '深色', light: '浅色' },
  en: { system: 'Follow system', dark: 'Dark', light: 'Light' }
}

const THEME_SETTINGS_KEY = 'theme'
const LAST_RESOLVED_KEY = 'lastResolved'

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false
}

function systemResolved(): 'light' | 'dark' {
  return prefersDark() ? 'dark' : 'light'
}

function initialTheme(): ThemeSnapshot {
  return { mode: 'system', resolved: systemResolved() }
}

function applyTheme(snapshot: ThemeSnapshot): void {
  document.documentElement.dataset.theme = snapshot.resolved
  document.documentElement.style.colorScheme = snapshot.resolved
}

const themeSubscribers = new Set<(snapshot: ThemeSnapshot) => void>()
let latestTheme: ThemeSnapshot = initialTheme()
let themeMqWired = false

function publishTheme(snapshot: ThemeSnapshot): void {
  latestTheme = snapshot
  applyTheme(snapshot)
  for (const fn of [...themeSubscribers]) fn(snapshot)
}

function settingsBridge(): AirshipBridge | undefined {
  return typeof window !== 'undefined' ? window.airship : undefined
}

function persistSetting(key: string, value: unknown): void {
  const bridge = settingsBridge()
  if (!bridge) return
  void Promise.resolve(bridge.settings.set(key, value)).catch(() => undefined)
}

export function setThemeMode(mode: ThemeMode): void {
  const resolved = mode === 'system' ? systemResolved() : mode
  publishTheme({ mode, resolved })
  persistSetting(THEME_SETTINGS_KEY, { mode })
  persistSetting(LAST_RESOLVED_KEY, resolved)
}

function wireSystemPreference(): void {
  if (themeMqWired || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  themeMqWired = true
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (latestTheme.mode !== 'system') return
    const resolved = systemResolved()
    publishTheme({ mode: 'system', resolved })
    persistSetting(LAST_RESOLVED_KEY, resolved)
  })
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const i = THEME_ORDER.indexOf(mode)
  return THEME_ORDER[(i + 1) % THEME_ORDER.length]!
}

export function useTheme(): {
  mode: ThemeMode
  resolved: 'light' | 'dark'
  setMode: (mode: ThemeMode) => void
} {
  const [snapshot, setSnapshot] = useState<ThemeSnapshot>(() => latestTheme)

  useEffect(() => {
    let alive = true
    const sync = (s: ThemeSnapshot): void => {
      if (alive) setSnapshot(s)
    }
    themeSubscribers.add(sync)
    wireSystemPreference()
    const bridge = settingsBridge()
    if (bridge) {
      void bridge.settings
        .get<{ mode?: unknown }>(THEME_SETTINGS_KEY, { mode: 'system' })
        .then((stored) => {
          if (!alive) return
          const raw = stored?.mode
          const mode: ThemeMode = raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system'
          const resolved = mode === 'system' ? systemResolved() : mode
          publishTheme({ mode, resolved })
        })
        .catch(() => undefined)
    }
    return () => {
      alive = false
      themeSubscribers.delete(sync)
    }
  }, [])

  useEffect(() => {
    applyTheme(snapshot)
  }, [snapshot])

  return { mode: snapshot.mode, resolved: snapshot.resolved, setMode: setThemeMode }
}

/* ---------------- language: per-app mode, system follow, persisted in app settings ---------------- */

export type Lang = 'zh' | 'en'
export type LangMode = 'auto' | Lang

export const LANG_SETTINGS_KEY = 'lang'
export const LANG_MODES: LangMode[] = ['auto', 'zh', 'en']

export const LANG_MODE_LABEL: Record<Lang, Record<LangMode, string>> = {
  zh: { auto: '跟随系统', zh: '简体中文', en: 'English' },
  en: { auto: 'Follow system', zh: '简体中文', en: 'English' }
}

export const LANG_LABEL: Record<Lang, string> = { zh: '语言', en: 'Language' }

const ZH_TAGS = new Set(['zh', 'zh-hans', 'zh-cn', 'zh-sg'])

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

export function pickLang(tags: string[] | string): Lang {
  const list = Array.isArray(tags) ? tags : [tags]
  for (const tag of list) {
    const hit = langFromLocale(tag)
    if (hit) return hit
  }
  return 'en'
}

export function systemLang(): Lang {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const list = nav ? (nav.languages && nav.languages.length ? Array.from(nav.languages) : nav.language ? [nav.language] : []) : []
  return pickLang(list)
}

export type Dict = Record<Lang, Record<string, string>>

function interpolate(text: string, vars: Record<string, unknown>): string {
  return String(text).replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
  )
}

export function t(lang: Lang, dict: Dict, key: string, vars: Record<string, unknown> = {}): string {
  const text = dict[lang][key] ?? dict.en[key] ?? key
  return interpolate(text, vars)
}

export function tn(lang: Lang, dict: Dict, key: string, count: number, vars: Record<string, unknown> = {}): string {
  const suffix = count === 1 ? '.one' : '.other'
  const text = dict[lang][key + suffix] ?? dict[lang][key] ?? dict.en[key + suffix] ?? dict.en[key] ?? key
  return interpolate(text, { ...vars, count })
}

interface LangSnapshot {
  mode: LangMode
  lang: Lang
}

const langSubscribers = new Set<(snapshot: LangSnapshot) => void>()
let latestLang: LangSnapshot = { mode: 'auto', lang: systemLang() }
let langListenerWired = false

function resolveLangMode(mode: LangMode): Lang {
  return mode === 'auto' ? systemLang() : mode
}

function applyLang(snapshot: LangSnapshot): void {
  document.documentElement.lang = snapshot.lang === 'zh' ? 'zh-CN' : 'en'
}

function publishLang(snapshot: LangSnapshot): void {
  latestLang = snapshot
  applyLang(snapshot)
  for (const fn of [...langSubscribers]) fn(snapshot)
}

export function setLangMode(mode: LangMode): void {
  publishLang({ mode, lang: resolveLangMode(mode) })
  persistSetting(LANG_SETTINGS_KEY, mode === 'auto' ? undefined : mode)
}

function wireLanguageChange(): void {
  if (langListenerWired || typeof window === 'undefined') return
  langListenerWired = true
  window.addEventListener('languagechange', () => {
    if (latestLang.mode === 'auto') publishLang({ mode: 'auto', lang: systemLang() })
  })
}

export function useLang(): { mode: LangMode; lang: Lang; setMode: (mode: LangMode) => void } {
  const [snap, setSnap] = useState<LangSnapshot>(() => latestLang)

  useEffect(() => {
    let alive = true
    const sync = (s: LangSnapshot): void => {
      if (alive) setSnap(s)
    }
    langSubscribers.add(sync)
    wireLanguageChange()
    const bridge = settingsBridge()
    if (bridge) {
      void bridge.settings
        .get<string>(LANG_SETTINGS_KEY, 'auto')
        .then((stored) => {
          if (!alive) return
          const mode: LangMode = stored === 'zh' || stored === 'en' ? stored : 'auto'
          publishLang({ mode, lang: resolveLangMode(mode) })
        })
        .catch(() => undefined)
    }
    return () => {
      alive = false
      langSubscribers.delete(sync)
    }
  }, [])

  useEffect(() => {
    applyLang(snap)
  }, [snap])

  return { mode: snap.mode, lang: snap.lang, setMode: setLangMode }
}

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

/* ---------------- icon button ---------------- */

export type IconName = 'back' | 'refresh' | 'start' | 'stop' | 'restart' | 'remove' | 'detail' | 'logs'

export function Glyph({ name }: { name: IconName }): JSX.Element {
  const box = { width: 17, height: 17, viewBox: '0 0 16 16', 'aria-hidden': true } as const
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  switch (name) {
    case 'back':
      return (
        <svg {...box}>
          <path d="M6.6 3.4 2.6 8l4 4.6M3 8h10.2" {...stroke} />
        </svg>
      )
    case 'start':
      return (
        <svg {...box}>
          <path d="M5.2 3.1v9.8L13 8Z" {...stroke} />
        </svg>
      )
    case 'stop':
      return (
        <svg {...box}>
          <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1" {...stroke} />
        </svg>
      )
    case 'restart':
      return (
        <svg {...box}>
          <path d="M13 8a5 5 0 1 1-1.5-3.6" {...stroke} />
          <path d="M12.9 1.9v2.9h-2.9" {...stroke} />
          <path d="M8 1.6v1.6" {...stroke} />
        </svg>
      )
    case 'remove':
      return (
        <svg {...box}>
          <path d="M2.8 4.3h10.4M6.4 4.3V2.8h3.2v1.5" {...stroke} />
          <path d="M4.2 4.3l.7 8.4h6.2l.7-8.4" {...stroke} />
          <path d="M6.8 6.6v4M9.2 6.6v4" {...stroke} />
        </svg>
      )
    case 'detail':
      return (
        <svg {...box}>
          <circle cx="8" cy="8" r="6.2" {...stroke} />
          <path d="M8 7.1v4" {...stroke} />
          <path d="M8 4.6v.1" {...stroke} strokeWidth={1.7} />
        </svg>
      )
    case 'logs':
      return (
        <svg {...box}>
          <path d="M3 4.2h10M3 8h10M3 11.8h7" {...stroke} />
        </svg>
      )
    default:
      return (
        <svg {...box}>
          <path d="M13.2 6.2A5.4 5.4 0 0 0 3.4 5.1" {...stroke} />
          <path d="M2.8 9.8a5.4 5.4 0 0 0 9.8 1.1" {...stroke} />
          <path d="M3.5 2.4v2.8H6.3M12.5 13.6v-2.8h-2.8" {...stroke} />
        </svg>
      )
  }
}

export interface IconButtonProps {
  icon: IconName
  label: string
  testId: string
  danger?: boolean
  disabled?: boolean
  on?: boolean
  className?: string
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
}

export function IconButton({ icon, label, testId, danger, disabled, on, className, onClick }: IconButtonProps): JSX.Element {
  const cls = ['icon-btn', className ?? '', danger ? 'icon-btn--danger' : '', on ? 'icon-btn--on' : ''].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      className={cls}
      data-test={testId}
      title={label}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      onClick={onClick}
    >
      <Glyph name={icon} />
    </button>
  )
}
