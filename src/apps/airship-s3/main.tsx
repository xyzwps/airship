import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import S3App from './s3App.tsx'

/**
 * The package's entry script: hands the manifest and component to the SDK host,
 * which draws the title bar, applies the theme, and skips padding per `flush`.
 *
 * `icon` is the relative path to the icon at the package root — icons are a file
 * convention, the manifest has no icon field (AP-007). The app side needs to know
 * nothing about the runtime beyond this one line: that is what "self-contained package" means.
 */
createAirshipApp({ meta: app, component: S3App, icon: './icon.png' })
