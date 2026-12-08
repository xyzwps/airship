import { useEffect, useState, type JSX } from 'react'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  markPerf,
  THEME_LABEL,
  THEME_ORDER,
  TitlebarSlot,
  useLang,
  useTheme,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { Button, SelectField, SettingsGroup, SettingsItem, SettingsMeta, Spinner, Tabs, TabsList, TabsTrigger } from '@airship/components'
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
 * delete), wslc run (a `wslc run` form + in-place execution + history).
 * Both Containers and Images depend entirely on `wslc.exe`, located by the backend that ships with
 * the app: no hit and the UI says "wslc is not available on this machine"; the wslc run page works
 * regardless of the lookup result, and only the "Run here" button ever speaks that missing-wslc
 * sentence (RB-039). Settings is an in-app view (not a fourth page): its entry button sits at the
 * right end of the tab band in the title bar (injected through the SDK's `TitlebarSlot`); pages stay
 * mounted behind it, and any tab click leaves the view — the tabs navigate as peers (CL-037).
 */

type Page = 'containers' | 'images' | 'run'

/** This app draws its own language switcher; the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch() {
  const { mode, lang, setMode } = useLang()
  return (
    <SelectField
      label={LANG_LABEL[lang]}
      value={mode}
      onChange={(next) => setMode(next as LangMode)}
      options={LANG_MODES.map((m) => ({ value: m, label: LANG_MODE_LABEL[lang][m] }))}
    />
  )
}

/** In-app settings view (CL-034~037): language, theme, version, back — no new window or route */
function SettingsView({ onBack }: { onBack: () => void }): JSX.Element {
  const { lang, t } = useUi()
  const theme = useTheme()
  const themeName = t('settings.theme')
  return (
    <div className="wsld__settings">
      <SettingsGroup>
        <SettingsItem title={t('settings.language')} description={t('settings.languageHint')}>
          <LangSwitch />
        </SettingsItem>
        <SettingsItem title={themeName} description={t('settings.themeHint')}>
          {/* The theme words are the SDK's shared vocabulary, in the tier of the language on screen */}
          <SelectField
            label={themeName}
            value={theme.mode}
            onChange={(next) => theme.setMode(next as ThemeMode)}
            options={THEME_ORDER.map((m) => ({ value: m, label: THEME_LABEL[lang][m] }))}
          />
        </SettingsItem>
        <SettingsMeta>{t('settings.version', { version: appVersion })}</SettingsMeta>
      </SettingsGroup>
      <div className="wsld__set-foot">
        {/* data-test: the label itself follows the language, the tests' handle must not */}
        <Button type="button" variant="outline" data-test="settings-back" onClick={onBack}>
          {t('settings.back')}
        </Button>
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
    // the tabs are peer navigation: from the settings view a click leaves it (CL-037)
    setSettingsOpen(false)
  }

  return (
    <div className="wsld">
      <TitlebarSlot>
        <div className="wsld__nav">
          <Tabs value={page} onValueChange={(next) => open(next as Page)}>
            {/* Radix stays silent when the already-open tab is clicked, so the band itself closes
                settings on any click: every tab reads as peer navigation (CL-037) */}
            <TabsList onClick={() => setSettingsOpen(false)}>
              <TabsTrigger value="containers">{t('nav.containers')}</TabsTrigger>
              <TabsTrigger value="images">{t('nav.images')}</TabsTrigger>
              {/* The third tab names the command it drives, so it stays literal under both languages. */}
              <TabsTrigger value="run" data-test="tab-compose">
                wslc run
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="wsld__nav-settings"
            aria-label={t('settings.open')}
            aria-pressed={settingsOpen}
            title={t('settings.open')}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            {t('settings.open')}
          </Button>
        </div>
      </TitlebarSlot>

      {checking && (
        <div className="placeholder">
          <Spinner label={t('app.locating')} />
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
