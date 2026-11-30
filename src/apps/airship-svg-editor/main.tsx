import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import AlbedoApp from './AlbedoApp.tsx'

/**
 * The package's entry script: hands the manifest and the component to the SDK host, which draws
 * the title bar and applies the theme.
 *
 * Albedo uses `flush`: the page body is its own three-column workbench (insert rail / stage /
 * inspector),
 * and padding would cut a ring off the stage's drop hotspot.

 */
createAirshipApp({ meta: app, component: AlbedoApp, icon: './icon.png' })
