import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import AirshipIconApp from './AirshipIconApp.tsx'

/**
 * The package's entry script: hand the manifest and component to the SDK host, which draws the title
 * bar, applies the theme, and honors flush by leaving no margins.
 *
 * `icon` is the relative path of the image at the package root — the icon is a file convention, and
 * the manifest has no icon field (AP-007). Apart from this one line the app side never needs to know
 * the runtime exists: that is what "the package is self-contained" means.
 */
createAirshipApp({ meta: app, component: AirshipIconApp, icon: './icon.png' })
