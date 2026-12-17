import type { AppApi } from '@airship/app-kit'
import { AppShell } from '@airship/app-kit/shell'
import { useEffect, useState, type JSX } from 'react'
import { Spinner, Tabs, TabsList, TabsTrigger } from '@airship/components'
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
 * sentence (RB-039). Settings opens as a modal over the pages from the shared title bar; pages stay
 * mounted behind it.
 */

type Page = 'containers' | 'images' | 'run'

export default function WsldApp({ api }: { api: AppApi }): JSX.Element {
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
    <AppShell settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen}>
    <div className="wsld">
      <div className="wsld__nav">
          <Tabs value={page} onValueChange={(next) => open(next as Page)}>
            <TabsList>
              <TabsTrigger value="containers">{t('nav.containers')}</TabsTrigger>
              <TabsTrigger value="images">{t('nav.images')}</TabsTrigger>
              {/* The third tab names the command it drives, so it stays literal under both languages. */}
              <TabsTrigger value="run" data-test="tab-compose">
                wslc run
              </TabsTrigger>
            </TabsList>
          </Tabs>
      </div>

      {checking && (
        <div className="placeholder">
          <Spinner label={t('app.locating')} />
          <span>{t('app.locating')}</span>
        </div>
      )}

      {!checking && (
        /* Pages stay mounted behind settings: selection and running actions survive the round trip */
        <div className="wsld__pages">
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
    </AppShell>
  )
}
