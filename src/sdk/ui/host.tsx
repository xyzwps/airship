import { StrictMode, Suspense, useEffect, useState, type ComponentType, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { createAirshipApi } from '../api.ts'
import { Titlebar } from './Titlebar.tsx'
import { TitlebarSlotProvider } from './titlebarSlot.tsx'
import { useTheme } from './theme.ts'
import { useReportShotReady } from '../shot.ts'
import '../styles/airship.css'
import type { AppApi } from '@airship/contract'
import type { AppMeta } from '@airship/contract'

/**
 * The app host shipped by the SDK.
 *
 * An airship package owns its document (`airship://<id>/index.html`), and the host
 * pieces grown inside that document come from here: the title bar (app name + the
 * slot band an app can fill through `TitlebarSlot` + the middle segment set by
 * `api.window.setTitle` + the theme key), theme application,
 * the `flush` spacing, the loading placeholder. These used to live in the runtime's
 * `AppHost.tsx`, with windows loading the runtime's app.html; after the move the
 * **runtime injects no DOM into an app window at all**.
 *
 * The title bar is the one host piece an app may take over whole - see `customTitlebar` below. There is
 * no half-measure where the host strip keeps its structure and an app repaints it: the bar is either the
 * host's or the app's. dago is the example of the second shape.
 *
 * One seam left for the tooling: once the host has rendered, it sets
 * `document.documentElement.dataset.airshipMounted` to the app id - that is how
 * "this window really painted something" gets checked, with no cooperation from the app.
 *
 * The three theme modes are changed by that key in the title bar, or by the app's own picker when it
 * draws the bar itself, and each app remembers its own mode (in the app's own settings file).
 */

export interface AirshipAppOptions {
  /** The app's own manifest, exactly what `app.ts` exports (no id - id has three other sources, see `resolveAppId`) */
  meta: AppMeta
  /** The app component: `({ api }) => …` */
  component: ComponentType<{ api: AppApi }>
  /** Relative path of that source image at the package root, only `'./icon.png'`; the title bar uses it for the 15px mark */
  icon?: string
  /** Tooling and entries that skip the packaging pipeline pass the id explicitly; otherwise the two automatic sources below apply */
  id?: string
  /**
   * The app draws the whole title bar itself (SH-037): the host renders no `Titlebar` at all, so the
   * strip, its colour, its height and its drag region are the app's own, and so is the app glyph -
   * `icon` means nothing to the host then. Everything else stays: theme application, `flush` spacing,
   * the loading placeholder, and `api.window.*` for the three controls (`WindowControls` is exported
   * so a self-drawn bar does not keep a second copy of them).
   */
  customTitlebar?: boolean
}

/**
 * The three sources of the id in a window's identity (highest priority first):
 *   1. an explicit argument (suites and tooling);
 *   2. `import.meta.env.AIRSHIP_APP_ID` injected at build time - packaging and the CLI
 *      build bring it from the `name` in package.json;
 *   3. the document's own address - `airship://<id>/…`, or `/apps/<id>/index.html` on the dev server.
 * The true source of the id is the package/directory name, not app.ts; if all three come up empty, fail loudly.
 */
export function resolveAppId(explicit?: string): string {
  if (explicit) return explicit
  const injected = import.meta.env.AIRSHIP_APP_ID
  if (injected) return injected
  const url = document.location.href
  const pkg = url.match(/^airship:\/\/([^/]+)\//)
  if (pkg?.[1]) return pkg[1]
  const dev = url.match(/\/apps\/([^/]+)\/(?:index\.html)?(?:[?#]|$)/)
  if (dev?.[1]) return dev[1]
  throw new Error(
    'cannot resolve the app id of this window: via an airship package or the CLI build the id is injected from the name in package.json, ' +
      'in a suite pass id to AirshipRoot'
  )
}

/**
 * Install an app into its own document. The app-side `main.tsx` writes this one line:
 *
 *   createAirshipApp({ meta: app, component: LifeApp, icon: './icon.png' })
 */
export function createAirshipApp(options: AirshipAppOptions): void {
  const container = document.getElementById('root')
  if (!container) throw new Error('#root is missing: the package entry html must carry <div id="root"></div>')

  createRoot(container).render(
    <StrictMode>
      <AirshipRoot {...options} />
    </StrictMode>
  )
}

/**
 * The host itself; `createAirshipApp` is just this mounted into `#root`.
 *
 * It is exported separately not for apps to use - an app writes that one line - but so the
 * three checks "what the title bar reads, which spacing tier, did it finish painting" have a
 * suite to hang on (`src/sdk/tests/appWindow.test.tsx`). Same render path, so there is no
 * "the host that is green in tests is not the host in the product".
 */
export function AirshipRoot({ meta, component: Component, icon, id, customTitlebar }: AirshipAppOptions): JSX.Element {
  const appId = resolveAppId(id)
  const [docTitle, setDocTitle] = useState<string | null>(null)
  const [api] = useState<AppApi>(() => createAirshipApi(appId, { onWindowTitle: setDocTitle }))
  // Paint the theme; the key that changes the mode is in the title bar, and every useTheme instance in this document follows
  useTheme()

  /**
   * Report ready once painted. Shot mode uses this to decide when to press the shutter -
   * a screenshot of the loading placeholder looks like a running app while proving nothing.
   */
  useEffect(() => {
    document.documentElement.dataset.airshipMounted = appId
  }, [appId])
  useReportShotReady([appId])

  return (
    <TitlebarSlotProvider>
      <div className="app-window">
        {/* SH-037: an app that takes the strip over gets no host title bar - not an empty one */}
        {!customTitlebar && (
          <Titlebar
            here={meta.name}
            center={docTitle}
            icon={icon ? <img src={icon} alt="" className="titlebar__app-glyph" /> : undefined}
          />
        )}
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
    </TitlebarSlotProvider>
  )
}
