import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import App from './App.tsx'

/**
 * The package's entry script: hands the manifest and the component to the SDK host, which draws
 * the title bar, applies the theme and leaves the margins.
 *
 * `icon` is the relative path of the source image at the package root. Beyond this one line the
 * app side never needs to know the runtime exists — that is what "the package is self-contained" means.
 */
createAirshipApp({ meta: app, component: App, icon: './icon.png' })
