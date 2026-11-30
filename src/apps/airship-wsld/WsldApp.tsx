import { useEffect, useState, type JSX } from 'react'
import { LangSelect, markPerf, useTheme } from '@airship/sdk'
import type { AppApi } from '@airship/contract'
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
 * sentence (RB-039).
 */

type Page = 'containers' | 'images' | 'run'

export default function WsldApp({ api }: { api: AppApi }): JSX.Element {
  useTheme()
  const { t } = useUi()

  const [runner, setRunner] = useState<WslcRunner | null>(null)
  const [checking, setChecking] = useState(true)
  const [page, setPage] = useState<Page>('containers')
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
        <span className="wsld__nav-lang">
          <LangSelect />
        </span>
      </div>

      {checking && (
        <div className="placeholder">
          <span className="spinner" />
          <span>{t('app.locating')}</span>
        </div>
      )}

      {!checking && (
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
  )
}
