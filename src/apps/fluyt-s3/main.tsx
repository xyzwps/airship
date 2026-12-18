import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import S3App from './s3App'

createFluytApp({ meta: app, component: S3App })
