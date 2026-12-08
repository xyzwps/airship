import { useEffect, useState, type JSX } from 'react'
import { useTitlebarSlotAttach } from './titlebarSlot.tsx'
import { THEME_LABEL, nextThemeMode, useTheme, type ThemeMode } from './theme.ts'

/**
 * Minimize / maximize-restore / close, as three buttons with the host's English accessible names and
 * the `window:maximized` subscription that picks the middle glyph.
 *
 * Exported on its own because an app may take the whole title bar over (SH-037): the actions and their
 * names are host wording, so a self-drawn bar reads them from here rather than keeping a second copy.
 * A fragment on purpose - the wrapper, its width and its drag exclusion belong to whoever draws the bar.
 */
export function WindowControls(): JSX.Element {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let alive = true
    void window.airship.window.isMaximized().then((v) => alive && setMaximized(v))

    const off = window.airship.on((event) => {
      if (event.kind === 'window:maximized' && alive) setMaximized(event.value)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  return (
    <>
      <button
        type="button"
        className="titlebar__btn"
        onClick={() => void window.airship.window.minimize()}
        aria-label="Minimize"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>

      <button
        type="button"
        className="titlebar__btn"
        onClick={() => void window.airship.window.toggleMaximize()}
        aria-label={maximized ? 'Restore' : 'Maximize'}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          {maximized ? (
            <>
              <rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" />
              <path d="M2.5 2.5v-2h7v7h-2" fill="none" stroke="currentColor" />
            </>
          ) : (
            <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" />
          )}
        </svg>
      </button>

      <button
        type="button"
        className="titlebar__btn titlebar__btn--close"
        onClick={() => void window.airship.window.close()}
        aria-label="Close"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
    </>
  )
}

/**
 * The host's title bar, drawn when the app does not take the strip over (SH-011; for the takeover
 * see `AirshipAppOptions.customTitlebar` and SH-037). Windows are frame:false, so the window buttons
 * have to live on a strip someone draws - these three come from `WindowControls` above.
 * The whole strip is draggable (-webkit-app-region: drag in the CSS), with the button group and the
 * app-injected slot band (SH-036, once it holds nodes) explicitly excluded.
 *
 * The theme key lives on this strip too: each app changes its own mode (the wording and the three-mode
 * cycle were taken over from the old launcher's key), and a change affects only this app - the runtime
 * holds no global theme.
 */
export function Titlebar({ here, center, icon }: { here?: string | null; center?: string | null; icon?: React.ReactNode }): JSX.Element {
  const { mode, setMode } = useTheme()
  const attachSlot = useTitlebarSlotAttach()
  const next = nextThemeMode(mode)

  return (
    <header className="titlebar">
      <div className="titlebar__brand">
        {icon ?? (
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="0" y="0" width="16" height="16" rx="4.2" fill="#e2e1f1" />
            <rect x="3.4" y="3" width="4.6" height="4.6" rx="1.3" fill="#f86e51" />
            <rect x="8.9" y="3" width="4.6" height="4.6" rx="1.3" fill="#80b6a8" />
            <circle cx="5.7" cy="10.6" r="2.3" fill="#98a5e9" />
            <rect x="8.9" y="8.3" width="4.6" height="4.6" rx="2" fill="#eba6b8" />
          </svg>
        )}
        {/* an app window reads only the app name: this window is that app, an "airship / " prefix would be redundant self-introduction */}
        <span>{here ?? 'airship'}</span>
      </div>

      {/* the app-injected band (SH-036): empty means drag surface, so a window that uses no slot
          keeps the strip exactly as SH-011 describes it */}
      <div className="titlebar__slot" ref={attachSlot} />

      <div className="titlebar__center">{center ?? ''}</div>

      <div className="titlebar__controls">
        {/* The `.en` tier on purpose: this sentence is host wording and stays whole (TH book), while the
         * app's own settings picker reads the tier of the language the interface speaks. */}
        <button
          type="button"
          className="titlebar__btn"
          onClick={() => setMode(next)}
          aria-label={`Theme: ${THEME_LABEL.en[mode]}, click to switch to ${THEME_LABEL.en[next]}`}
          title={`Theme: ${THEME_LABEL.en[mode]} (click to switch to ${THEME_LABEL.en[next]})`}
        >
          <ThemeGlyph mode={mode} />
        </button>

        <WindowControls />
      </div>
    </header>
  )
}

/** One glyph per mode: crescent / sun / half-filled circle (moved over as-is from the launcher's key) */
function ThemeGlyph({ mode }: { mode: ThemeMode }): JSX.Element {
  const box = { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': true } as const
  if (mode === 'dark') {
    // crescent
    return (
      <svg {...box}>
        <path
          d="M10.2 1.6a6.4 6.4 0 1 0 4.2 8.6A5.2 5.2 0 0 1 10.2 1.6Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (mode === 'light') {
    // sun: a circle in the middle, eight rays around it
    return (
      <svg {...box}>
        <circle cx="8" cy="8" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M8 .9v1.9M8 13.2v1.9M.9 8h1.9M13.2 8h1.9M3 3l1.4 1.4M11.6 11.6 13 13M13 3l-1.4 1.4M4.4 11.6 3 13" />
        </g>
      </svg>
    )
  }
  // follow system: a circle, half filled and half empty
  return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 1.8a6.2 6.2 0 0 1 0 12.4Z" fill="currentColor" />
    </svg>
  )
}
