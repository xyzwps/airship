import { useEffect, useState, type JSX } from 'react'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  markPerf,
  THEME_LABEL,
  THEME_ORDER,
  useLang,
  useTheme,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { version as appVersion } from './package.json'
import { locateWslc, makeRunner, type WslcRunner } from './cli'
import { useUi } from './lang'
import { ContainersView } from './ContainersView'
import { ImagesView } from './ImagesView'
import { RunView } from './RunView'
import './airship-wsld.css'

/**
 * wsld — a graphical shell over wslc.
 *
 * Three pages: Containers (list + detail + lifecycle actions + logs), Images (list + pull +
 * delete), Compose (a `wslc run` form + in-place execution + history).
 * Both Containers and Images depend entirely on `wslc.exe`, located by the backend that ships with
 * the app: no hit and the UI says "wslc is not available on this machine"; the Compose page works
 * regardless of the lookup result, and only the "Run here" button ever speaks that missing-wslc
 * sentence (RB-039). Settings is an in-app view (not a fourth page): its entry button sits at the
 * right end of the tab strip; pages stay mounted behind it.
 */

type Page = 'containers' | 'images' | 'run'

/** This app draws its own language switcher; the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch({ className = 'select' }: { className?: string }) {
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

/** In-app settings view (CL-034~036): language, theme, version, back — no new window or route */
function SettingsView({ onBack }: { onBack: () => void }): JSX.Element {
  const { t } = useUi()
  const theme = useTheme()
  const themeName = t('settings.theme')
  return (
    <div className="wsld__settings">
      <div className="wsld__set-row">
        <span className="wsld__field">{t('settings.language')}</span>
        <LangSwitch />
      </div>
      <div className="wsld__set-row">
        <span className="wsld__field">{themeName}</span>
        {/* The theme words are the SDK's (same as the host titlebar); they stay English under either language */}
        <select
          className="select"
          aria-label={themeName}
          title={themeName}
          value={theme.mode}
          onChange={(e) => theme.setMode(e.target.value as ThemeMode)}
        >
          {THEME_ORDER.map((m) => (
            <option key={m} value={m}>
              {THEME_LABEL[m]}
            </option>
          ))}
        </select>
      </div>
      <div className="wsld__set-row">
        <span className="wsld__notice">{t('settings.version', { version: appVersion })}</span>
      </div>
      <div className="wsld__set-foot">
        {/* data-test: the label itself follows the language, the tests' handle must not */}
        <button type="button" className="btn" data-test="settings-back" onClick={onBack}>
          {t('settings.back')}
        </button>
      </div>
    </div>
  )
}

export default function WsldApp({ api }: { api: AppApi }): JSX.Element {
  useTheme()
  const { t } = useUi()

  const [runner, setRunner] = useState<WslcRunner | null>(null)
  const [checking, setChecking] = useState(true)
  const [page, setPage] = useState<Page>('containers')
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Pages never visited do not pre-spawn a process to load data; once visited they stay mounted —
  // switching back and forth keeps the selection and any action still running
  const [seen, setSeen] = useState<Record<Page, boolean>>({ containers: true, images: false, run: false })

  useEffect(() => {
    let alive = true
    void locateWslc(api)
      .then((exe) => {
        if (!alive) return
        setChecking(false)
        if (exe) {
          markPerf('wslc located')
          setRunner(makeRunner(api))
        }
      })
      .catch(() => {
        // The path lookup itself failed (this machine has no app-shipped backend): also say "unavailable", never crash the UI
        if (alive) setChecking(false)
      })
    return () => {
      alive = false
    }
  }, [api])

  const open = (target: Page): void => {
    setPage(target)
    setSeen((prev) => (prev[target] ? prev : { ...prev, [target]: true }))
  }

  return (
    <div className="wsld">
      <div className="wsld__nav">
        <button
          type="button"
          className={`wsld__navbtn${page === 'containers' ? ' wsld__navbtn--on' : ''}`}
          onClick={() => open('containers')}
        >
          {t('nav.containers')}
        </button>
        <button
          type="button"
          className={`wsld__navbtn${page === 'images' ? ' wsld__navbtn--on' : ''}`}
          onClick={() => open('images')}
        >
          {t('nav.images')}
        </button>
        <button
          type="button"
          className={`wsld__navbtn${page === 'run' ? ' wsld__navbtn--on' : ''}`}
          data-test="tab-compose"
          onClick={() => open('run')}
        >
          {t('nav.compose')}
        </button>
        <button
          type="button"
          className={`wsld__navbtn wsld__nav-settings${settingsOpen ? ' wsld__navbtn--on' : ''}`}
          aria-label={t('settings.open')}
          title={t('settings.open')}
          onClick={() => setSettingsOpen(true)}
        >
          {t('settings.open')}
        </button>
      </div>

      {checking && (
        <div className="placeholder">
          <span className="spinner" />
          <span>{t('app.locating')}</span>
        </div>
      )}

      {settingsOpen && <SettingsView onBack={() => setSettingsOpen(false)} />}

      {!checking && (
        /* Pages stay mounted behind settings: selection and running actions survive the round trip */
        <div className="wsld__pages" hidden={settingsOpen}>
          {seen.run && (
            <div hidden={page !== 'run'}>
              <RunView api={api} runner={runner} />
            </div>
          )}

          {page !== 'run' && runner === null && (
            <div className="placeholder">
              <span className="wsld__missing">{t('wslc.missing')}</span>
            </div>
          )}

          {runner !== null && (
            <>
              <div hidden={page !== 'containers'}>
                <ContainersView runner={runner} />
              </div>
              {seen.images && (
                <div hidden={page !== 'images'}>
                  <ImagesView runner={runner} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
