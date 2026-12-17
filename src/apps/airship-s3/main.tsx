import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import S3App from './s3App'

createAirshipApp({ meta: app, component: S3App })
