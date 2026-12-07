import { useEffect, useState } from 'react'
import type { ThemeSnapshot } from '@airship/contract'
import type { Lang } from './lang.tsx'

/**
 * The theme.
 *
 * Each app remembers its own mode, in its own settings file (the runtime holds no global theme, and
 * there is no "other windows follow along" - one app has one window).
 * The render side reads `airship.theme()` and changes the mode with `airship.setTheme()`; what
 * "follow the system" actually resolves to is computed by **this window** with matchMedia and passed
 * in - the main process has no matchMedia and should not guess.
 *
 * One document may hold several useTheme instances (one in the host, another in an app component that
 * paints with resolved): they each read on mount, but **one mode change updates every instance in this
 * document** - through a module-level subscriber table, not through a runtime broadcast (one app, one
 * window, so there is no cross-window synchronization).
 *
 * It lands as <html data-theme> plus CSS variables, so apps never implement a palette of their own.
 */

export type ThemeMode = ThemeSnapshot['mode']

/**
 * The three mode names. That key in the title bar cycles in this order: follow system - dark - light -
 * follow system. The order is a presentation decision written down once instead of scattered through buttons.
 */
export const THEME_ORDER: ThemeMode[] = ['system', 'dark', 'light']

/** User-visible copy, not code naming: the specs pin these words verbatim, one tier per language, so a
 * Chinese interface never paints an English option inside a translated row. The title bar keys on the
 * English tier: the sentence around the mode name is host wording and stays together (TH book). */
export const THEME_LABEL: Record<Lang, Record<ThemeMode, string>> = {
  zh: { system: '跟随系统', dark: '深色', light: '浅色' },
  en: { system: 'Follow system', dark: 'Dark', light: 'Light' }
}

/** Which mode a click lands on */
export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const i = THEME_ORDER.indexOf(mode)
  return THEME_ORDER[(i + 1) % THEME_ORDER.length]!
}

function prefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

function apply(snapshot: ThemeSnapshot): void {
  document.documentElement.dataset.theme = snapshot.resolved
  document.documentElement.style.colorScheme = snapshot.resolved
}

/** First-frame fallback: paint by the system preference before the bridge answers, so there is no white flash */
function initial(): ThemeSnapshot {
  const resolved = prefersDark() ? 'dark' : 'light'
  return { mode: 'system', resolved }
}

/* ---------------- synchronization inside this document ---------------- */

const subscribers = new Set<(s: ThemeSnapshot) => void>()

/** The last settled snapshot: only used to decide "should a system-preference change be followed", not as the mount value (each instance reads the bridge itself) */
let latest: ThemeSnapshot | null = null

function publish(snapshot: ThemeSnapshot): void {
  latest = snapshot
  for (const fn of [...subscribers]) fn(snapshot)
}

/** Change this app's theme mode, effective at once; not through the settings surface (window chrome family) */
function setMode(mode: ThemeMode): void {
  // what 'system' resolves to is computed by this window: the main process has no matchMedia and should not guess
  const hint = mode === 'system' ? (prefersDark() ? 'dark' : 'light') : undefined
  void window.airship
    .setTheme(mode, hint)
    .then((s) => publish(s))
    .catch(() => undefined)
}

/** When the system preference changes, the follow-system mode has to run the setting once more. One listener for the whole document */
let mqWired = false
function wireSystemPreference(): void {
  if (mqWired || typeof window === 'undefined') return
  mqWired = true
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (latest?.mode === 'system') setMode('system')
  })
}

export function useTheme(): {
  mode: ThemeMode
  resolved: 'light' | 'dark'
  setMode: (mode: ThemeMode) => void
} {
  const [snapshot, setSnapshot] = useState<ThemeSnapshot>(initial)

  useEffect(() => {
    let alive = true
    const sync = (s: ThemeSnapshot): void => {
      if (alive) setSnapshot(s)
    }
    subscribers.add(sync)
    wireSystemPreference()
    void window.airship
      .theme()
      .then((s) => {
        if (!alive) return
        latest = s
        setSnapshot(s)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      subscribers.delete(sync)
    }
  }, [])

  useEffect(() => apply(snapshot), [snapshot])

  return { mode: snapshot.mode, resolved: snapshot.resolved, setMode }
}
