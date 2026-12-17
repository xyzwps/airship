/**
 * Shared UI shell for the React apps: the custom title bar (app glyph, name, document title,
 * settings button, window controls) and the common in-window settings view (language, theme,
 * version) while each app keeps its own layout and wording. The shell owns only the parts every
 * app used to copy: title-bar controls wired to the window bridge, vocabulary for the settings
 * rows, the two pickers wired to useLang/useTheme, and the version read from app paths.
 */

import { useEffect, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  SelectField,
  SettingsGroup,
  SettingsItem,
  SettingsMeta
} from '@airship/components'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  t,
  useAppWindow,
  useLang,
  useTheme,
  type Dict,
  type LangMode,
  type ThemeMode
} from './index.tsx'

const SHELL_STR: Dict = {
  zh: {
    settings: '设置',
    languageHint: '界面文字用哪一种语言',
    theme: '主题',
    themeHint: '浅色、深色或跟随系统',
    version: '版本 {version}',
    back: '返回',
    minimize: '最小化',
    maximize: '最大化',
    restore: '还原',
    close: '关闭'
  },
  en: {
    settings: 'Settings',
    languageHint: 'Which language the interface speaks',
    theme: 'Theme',
    themeHint: 'Light, dark, or follow the system',
    version: 'Version {version}',
    back: 'Back',
    minimize: 'Minimize',
    maximize: 'Maximize',
    restore: 'Restore',
    close: 'Close'
  }
}

/** The three frameless-window buttons; the middle glyph follows the window's maximized state. */
function WindowControls({ say }: { say: (key: string) => string }): JSX.Element {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.airship : undefined
    if (!bridge) return
    let alive = true
    void bridge.window
      .isMaximized()
      .then((value) => {
        if (alive) setMaximized(value)
      })
      .catch(() => undefined)
    const off = bridge.on((event) => {
      if (event.kind === 'window:maximized' && alive) setMaximized(event.value)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  return (
    <div className="app-titlebar__controls">
      <button
        type="button"
        className="app-titlebar__btn"
        aria-label={say('minimize')}
        title={say('minimize')}
        onClick={() => void window.airship?.window.minimize()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" stroke="currentColor" strokeWidth="1" shapeRendering="crispEdges" />
        </svg>
      </button>
      <button
        type="button"
        className="app-titlebar__btn"
        aria-label={maximized ? say('restore') : say('maximize')}
        title={maximized ? say('restore') : say('maximize')}
        onClick={() => void window.airship?.window.toggleMaximize()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          {maximized ? (
            <>
              <rect
                x="0.5"
                y="2.5"
                width="7"
                height="7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
                shapeRendering="crispEdges"
              />
              <path
                d="M2.5 2.5v-2h7v7h-2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
                shapeRendering="crispEdges"
              />
            </>
          ) : (
            <rect
              x="0.5"
              y="0.5"
              width="9"
              height="9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              shapeRendering="crispEdges"
            />
          )}
        </svg>
      </button>
      <button
        type="button"
        className="app-titlebar__btn app-titlebar__btn--close"
        aria-label={say('close')}
        title={say('close')}
        onClick={() => void window.airship?.window.close()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" shapeRendering="crispEdges" />
        </svg>
      </button>
    </div>
  )
}

export interface AppShellProps {
  children: ReactNode
  settingsOpen: boolean
  onSettingsOpenChange: (open: boolean) => void
  /** The app version to print; left out, the shell asks the preload paths bridge. */
  version?: string
  /** App-specific rows rendered under the shell's language/theme group inside the settings view. */
  settingsExtra?: ReactNode
}

export function AppShell({ children, settingsOpen, onSettingsOpenChange, version, settingsExtra }: AppShellProps): JSX.Element {
  const { lang, mode: langMode, setMode: setLangMode } = useLang()
  const { mode: themeMode, setMode: setThemeMode } = useTheme()
  const chrome = useAppWindow()
  const [loadedVersion, setLoadedVersion] = useState('')
  const [iconOk, setIconOk] = useState(true)

  useEffect(() => {
    if (version !== undefined) return
    let alive = true
    const bridge = typeof window !== 'undefined' ? window.airship : undefined
    if (!bridge) return
    void bridge.paths()
      .then((paths) => {
        if (alive) setLoadedVersion(paths.runtimeVersion)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [version])

  const say = (key: string, vars?: Record<string, unknown>): string => t(lang, SHELL_STR, key, vars)
  const shownVersion = version ?? loadedVersion

  const titlebar =
    chrome.titlebarSlot === null
      ? null
      : createPortal(
          <header className="app-titlebar">
            <div className="app-titlebar__brand">
              {iconOk && (
                <img
                  className="app-titlebar__icon"
                  src="./icon.png"
                  alt=""
                  draggable={false}
                  onError={() => setIconOk(false)}
                />
              )}
              <span className="app-titlebar__name">{chrome.meta.name}</span>
            </div>
            <div className="app-titlebar__title">{chrome.docTitle ?? ''}</div>
            <div className="app-titlebar__end">
              <button
                type="button"
                className="app-titlebar__settings"
                aria-label={say('settings')}
                title={say('settings')}
                onClick={() => onSettingsOpenChange(true)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
              <WindowControls say={(key) => say(key)} />
            </div>
          </header>,
          chrome.titlebarSlot
        )

  return (
    <>
      {titlebar}
      {children}
      <Dialog open={settingsOpen} onOpenChange={onSettingsOpenChange}>
        <DialogContent
          data-test="settings-view"
          className="settings-view"
          aria-describedby={undefined}
          overlayTestId="settings-backdrop"
          onEscapeKeyDown={(e) => {
            // An open language/theme picker consumes Escape first; close the list, not the view.
            if (e.defaultPrevented) e.preventDefault()
          }}
        >
          <div className="settings-view__inner">
            <DialogHeader className="settings-view__head">
              <DialogTitle>{say('settings')}</DialogTitle>
              <Button
                type="button"
                variant="outline"
                data-test="settings-back"
                onClick={() => onSettingsOpenChange(false)}
              >
                {say('back')}
              </Button>
            </DialogHeader>
            <SettingsGroup>
              <SettingsItem title={LANG_LABEL[lang]} description={say('languageHint')}>
                <SelectField
                  testId="language-mode"
                  label={LANG_LABEL[lang]}
                  value={langMode}
                  onChange={(next) => setLangMode(next as LangMode)}
                  options={LANG_MODES.map((m) => ({ value: m, label: LANG_MODE_LABEL[lang][m] }))}
                />
              </SettingsItem>
              <SettingsItem title={say('theme')} description={say('themeHint')}>
                <SelectField
                  testId="theme-mode"
                  label={say('theme')}
                  value={themeMode}
                  onChange={(next) => setThemeMode(next as ThemeMode)}
                  options={THEME_ORDER.map((m) => ({ value: m, label: THEME_LABEL[lang][m] }))}
                />
              </SettingsItem>
              {shownVersion !== '' && (
                <SettingsMeta testId="app-version">{say('version', { version: shownVersion })}</SettingsMeta>
              )}
            </SettingsGroup>
            {settingsExtra}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
